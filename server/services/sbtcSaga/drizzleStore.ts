import { and, asc, eq, lte, or, sql } from "drizzle-orm";
import { getDb } from "../../db";
import {
  sandboxSbtcEvents as events,
  sandboxSbtcInbox as inbox,
  sandboxSbtcOutbox as outbox,
  sandboxSbtcSagas as sagas,
} from "../../../drizzle/sbtcSaga";
import {
  assertCommit,
  assertSameIntent,
  LeaseLostError,
  makeOutbox,
  SagaError,
  type Commit,
  type Inbox,
  type Outbox,
  type Saga,
  type SagaStore,
} from "./model";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export class DrizzleSagaStore implements SagaStore {
  constructor(private database?: Db) {}
  private async db() {
    const db = this.database ?? (await getDb());
    if (!db) throw new Error("Banco sandbox indisponível.");
    return db;
  }
  async create(candidate: Saga) {
    const db = await this.db();
    return db.transaction(async tx => {
      await tx
        .insert(sagas)
        .values(candidate)
        .onDuplicateKeyUpdate({ set: { idempotencyKey: sql`idempotencyKey` } });
      const [saved] = await tx
        .select()
        .from(sagas)
        .where(
          and(
            eq(sagas.ownerUserId, candidate.ownerUserId),
            eq(sagas.idempotencyKey, candidate.idempotencyKey)
          )
        )
        .for("update");
      if (!saved) throw new SagaError("COLISAO_DE_IDENTIFICADOR", "permanent");
      assertSameIntent(saved, candidate);
      if (saved.id === candidate.id)
        await tx
          .insert(events)
          .values({
            id: `${saved.id}:created`,
            sagaId: saved.id,
            type: "saga.created",
            payload: JSON.stringify({ mode: "sandbox", simulated: true }),
            createdAtMs: candidate.createdAtMs,
          })
          .onDuplicateKeyUpdate({ set: { id: sql`id` } });
      return saved;
    });
  }
  async acceptNotification(sagaId: string, message: Inbox, now: number) {
    const db = await this.db();
    try {
      return await db.transaction(async tx => {
        const [saga] = await tx
          .select()
          .from(sagas)
          .where(eq(sagas.id, sagaId))
          .for("update");
        if (
          !saga ||
          saga.paymentId !== message.paymentId ||
          message.sagaId !== sagaId
        )
          throw new SagaError("PAGAMENTO_NAO_PERTENCE_A_SAGA", "permanent");
        const [seen] = await tx
          .select()
          .from(inbox)
          .where(eq(inbox.id, message.id))
          .for("update");
        if (seen) return false;
        await tx.insert(inbox).values(message);
        await tx
          .insert(events)
          .values({
            id: `${sagaId}:webhook`,
            sagaId,
            type: "pix.webhook.received",
            payload: JSON.stringify({
              paymentId: message.paymentId,
              signatureVerified: true,
            }),
            createdAtMs: now,
          });
        // Notificação repetida não reabre job concluído nem ressuscita uma saga bloqueada.
        if (saga.state === "pix_pending")
          await tx.insert(outbox).values(makeOutbox(sagaId, "verify_pix", now));
        return true;
      });
    } catch (error) {
      // Uma corrida pode ultrapassar a leitura inicial em bancos com snapshot MVCC.
      // O índice UNIQUE é a última defesa. Não ignora erros de banco indiscriminadamente.
      const cause = (error as { cause?: { errno?: number } }).cause;
      if (
        cause?.errno === 1062 ||
        (error as { errno?: number }).errno === 1062
      ) {
        const [saved] = await db
          .select()
          .from(inbox)
          .where(eq(inbox.id, message.id));
        if (saved?.sagaId === sagaId && saved.paymentId === message.paymentId)
          return false;
      }
      throw error;
    }
  }
  async snapshot(sagaId: string) {
    const db = await this.db();
    return db.transaction(async tx => {
      const [saga] = await tx.select().from(sagas).where(eq(sagas.id, sagaId));
      if (!saga) return null;
      const messages = await tx
        .select()
        .from(outbox)
        .where(eq(outbox.sagaId, sagaId))
        .orderBy(asc(outbox.id));
      const history = await tx
        .select()
        .from(events)
        .where(eq(events.sagaId, sagaId))
        .orderBy(asc(events.createdAtMs), asc(events.id));
      const received = await tx
        .select()
        .from(inbox)
        .where(eq(inbox.sagaId, sagaId));
      return { saga, outbox: messages, events: history, inbox: received };
    });
  }
  async claim(sagaId: string, token: string, now: number, leaseMs: number) {
    const db = await this.db();
    return db.transaction(async tx => {
      // Lock somente da mensagem elegível; não mantém transação aberta durante chamadas ao provider.
      const [job] = await tx
        .select()
        .from(outbox)
        .where(
          and(
            eq(outbox.sagaId, sagaId),
            or(
              and(eq(outbox.status, "ready"), lte(outbox.availableAtMs, now)),
              and(eq(outbox.status, "leased"), lte(outbox.leaseUntilMs, now))
            )
          )
        )
        .orderBy(asc(outbox.availableAtMs), asc(outbox.id))
        .limit(1)
        .for("update");
      if (!job) return null;
      const claimed: Outbox = {
        ...job,
        status: "leased",
        attempts: job.attempts + 1,
        leaseToken: token,
        leaseUntilMs: now + leaseMs,
      };
      await tx
        .update(outbox)
        .set({
          status: claimed.status,
          attempts: claimed.attempts,
          leaseToken: token,
          leaseUntilMs: claimed.leaseUntilMs,
        })
        .where(eq(outbox.id, job.id));
      return claimed;
    });
  }
  private async locked(tx: Tx, job: Outbox, now: number) {
    const [current] = await tx
      .select()
      .from(outbox)
      .where(eq(outbox.id, job.id))
      .for("update");
    if (
      !current ||
      current.status !== "leased" ||
      current.leaseToken !== job.leaseToken ||
      current.leaseUntilMs === null ||
      current.leaseUntilMs <= now
    )
      throw new LeaseLostError("Lease expirado ou substituído.");
    const [saga] = await tx
      .select()
      .from(sagas)
      .where(eq(sagas.id, job.sagaId))
      .for("update");
    if (!saga) throw new SagaError("SAGA_AUSENTE", "permanent");
    return saga;
  }
  async commit(job: Outbox, change: Commit, now: number) {
    const db = await this.db();
    await db.transaction(async tx => {
      const saga = await this.locked(tx, job, now);
      assertCommit(saga, job, change);
      await tx
        .update(sagas)
        .set({
          ...change.patch,
          state: change.state,
          version: saga.version + 1,
          updatedAtMs: now,
          lastError: null,
        })
        .where(and(eq(sagas.id, saga.id), eq(sagas.version, saga.version)));
      await tx
        .insert(events)
        .values({
          id: `${job.id}:completed`,
          sagaId: saga.id,
          type: change.event.type,
          payload: change.event.payload,
          createdAtMs: now,
        });
      await tx
        .update(outbox)
        .set({
          status: "done",
          leaseToken: null,
          leaseUntilMs: null,
          lastError: null,
        })
        .where(eq(outbox.id, job.id));
      if (change.next)
        await tx.insert(outbox).values(makeOutbox(saga.id, change.next, now));
    });
  }
  async retry(job: Outbox, code: string, now: number, delayMs: number) {
    const db = await this.db();
    await db.transaction(async tx => {
      const saga = await this.locked(tx, job, now);
      await tx
        .update(outbox)
        .set({
          status: "ready",
          leaseToken: null,
          leaseUntilMs: null,
          availableAtMs: now + delayMs,
          lastError: code,
        })
        .where(eq(outbox.id, job.id));
      await tx
        .update(sagas)
        .set({ lastError: code, updatedAtMs: now })
        .where(eq(sagas.id, saga.id));
      await tx
        .insert(events)
        .values({
          id: `${job.id}:retry:${job.attempts}`,
          sagaId: saga.id,
          type: "step.retry_scheduled",
          payload: JSON.stringify({
            command: job.command,
            attempt: job.attempts,
            code,
            delayMs,
          }),
          createdAtMs: now,
        });
    });
  }
  async reconcile(job: Outbox, code: string, now: number) {
    const db = await this.db();
    await db.transaction(async tx => {
      const saga = await this.locked(tx, job, now);
      await tx
        .update(outbox)
        .set({
          status: "dead",
          leaseToken: null,
          leaseUntilMs: null,
          lastError: code,
        })
        .where(eq(outbox.id, job.id));
      await tx
        .update(sagas)
        .set({
          state: "needs_reconciliation",
          lastError: code,
          version: saga.version + 1,
          updatedAtMs: now,
        })
        .where(eq(sagas.id, saga.id));
      await tx
        .insert(events)
        .values({
          id: `${job.id}:reconciliation`,
          sagaId: saga.id,
          type: "saga.needs_reconciliation",
          payload: JSON.stringify({
            command: job.command,
            previousState: saga.state,
            code,
          }),
          createdAtMs: now,
        });
    });
  }
}
