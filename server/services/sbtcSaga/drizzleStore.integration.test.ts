import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { createPool } from "mysql2/promise";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  sandboxSbtcEvents as events,
  sandboxSbtcInbox as inbox,
  sandboxSbtcOutbox as outbox,
  sandboxSbtcSagas as sagas,
} from "../../../drizzle/sbtcSaga";
import { DrizzleSagaStore } from "./drizzleStore";
import { SandboxSbtcOrchestrator } from "./orchestrator";
import { DeterministicSandboxProviders } from "./sandboxProviders";
import { signedSandboxNotification } from "./testing";

// Não roda no pnpm test comum. Requer opt-in explícito e banco já migrado de sandbox.
// Escreve APENAS nestas quatro tabelas, em IDs únicos, e remove APENAS suas próprias linhas.
const enabled = process.env.RUN_SBTC_SAGA_DB_TESTS === "1";
const secret = "integration-test-fixture-secret";
const ids: string[] = [];
let pool: ReturnType<typeof createPool>;
let db: ReturnType<typeof drizzle>;
let store: DrizzleSagaStore;
let now = 1_794_748_230_000;
function engine() {
  return new SandboxSbtcOrchestrator(
    store,
    new DeterministicSandboxProviders(),
    { webhookSecret: secret, now: () => now }
  );
}
async function created() {
  const instance = engine();
  const saga = await instance.create({
    ownerUserId: 2_000_000_000,
    idempotencyKey: `integration-${randomUUID()}`,
    amountCents: "100000",
    recipient: "ST000000000000000000002AMW42H",
  });
  ids.push(saga.id);
  return { instance, saga };
}
describe.skipIf(!enabled)("DrizzleSagaStore — banco sandbox", () => {
  beforeAll(async () => {
    if (process.env.NODE_ENV === "production" || !process.env.DATABASE_URL)
      throw new Error(
        "Os testes SQL exigem DATABASE_URL de sandbox e NODE_ENV não production."
      );
    pool = createPool({ uri: process.env.DATABASE_URL, connectionLimit: 4 });
    db = drizzle(pool);
    store = new DrizzleSagaStore(db);
    // Consulta só leitura para verificar a migração antes de criar fixtures.
    await db.select({ id: sagas.id }).from(sagas).limit(1);
  });
  afterEach(async () => {
    if (!db || ids.length === 0) return;
    await db.delete(events).where(inArray(events.sagaId, ids));
    await db.delete(inbox).where(inArray(inbox.sagaId, ids));
    await db.delete(outbox).where(inArray(outbox.sagaId, ids));
    await db.delete(sagas).where(inArray(sagas.id, ids));
    ids.length = 0;
  });
  afterAll(async () => {
    if (pool) await pool.end();
  });
  it("completa as quatro etapas com evidência persistida", async () => {
    const { instance, saga } = await created();
    await instance.receiveWebhook(signedSandboxNotification(saga, secret, now));
    await instance.drain(saga.id);
    const result = (await store.snapshot(saga.id))!;
    expect(result.saga.state).toBe("sbtc_mint_confirmed");
    expect(result.saga.sbtcSats).toBe("249000");
    expect(result.outbox.every(message => message.status === "done")).toBe(
      true
    );
    expect(result.events).toHaveLength(6);
  });
  it("unicidade de inbox e outbox sobrevive a notificações concorrentes", async () => {
    const { instance, saga } = await created();
    const results = await Promise.all(
      Array.from({ length: 4 }, (_, i) =>
        instance.receiveWebhook(
          signedSandboxNotification(saga, secret, now, `delivery-${i}`)
        )
      )
    );
    expect(results.filter(result => result.accepted)).toHaveLength(1);
    const snapshot = (await store.snapshot(saga.id))!;
    expect(snapshot.inbox).toHaveLength(1);
    expect(snapshot.outbox).toHaveLength(1);
  });
  it("lock do lease impede dois workers de adquirir a mesma mensagem", async () => {
    const { instance, saga } = await created();
    await instance.receiveWebhook(signedSandboxNotification(saga, secret, now));
    const claims = await Promise.all([
      store.claim(saga.id, randomUUID(), now, 60000),
      store.claim(saga.id, randomUUID(), now, 60000),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    const oldJob = claims.find(Boolean)!;
    now += 60001;
    const newJob = (await store.claim(saga.id, randomUUID(), now, 60000))!;
    expect(newJob.leaseToken).not.toBe(oldJob.leaseToken);
    await expect(
      store.commit(
        oldJob,
        {
          state: "pix_confirmed",
          next: "buy_btc",
          event: { type: "pix.confirmed", payload: "{}" },
        },
        now
      )
    ).rejects.toThrow("Lease");
    await store.commit(
      newJob,
      {
        state: "pix_confirmed",
        next: "buy_btc",
        event: { type: "pix.confirmed", payload: "{}" },
      },
      now
    );
    expect((await store.snapshot(saga.id))!.saga.version).toBe(1);
  });
  it("erro de unicidade após UPDATE reverte estado, evento, ack e próxima etapa", async () => {
    const { instance, saga } = await created();
    await instance.receiveWebhook(signedSandboxNotification(saga, secret, now));
    const job = (await store.claim(saga.id, randomUUID(), now, 60000))!;
    // Injeta falha SQL real na inserção do evento depois do UPDATE da saga.
    await db
      .insert(events)
      .values({
        id: `${job.id}:completed`,
        sagaId: saga.id,
        type: "injected.test.failure",
        payload: "{}",
        createdAtMs: now,
      });
    const before = (await store.snapshot(saga.id))!;
    await expect(
      store.commit(
        job,
        {
          state: "pix_confirmed",
          next: "buy_btc",
          event: { type: "pix.confirmed", payload: "{}" },
        },
        now
      )
    ).rejects.toThrow();
    expect(await store.snapshot(saga.id)).toEqual(before);
    await db.delete(events).where(eq(events.id, `${job.id}:completed`));
    await store.commit(
      job,
      {
        state: "pix_confirmed",
        next: "buy_btc",
        event: { type: "pix.confirmed", payload: "{}" },
      },
      now
    );
    expect(
      (await store.snapshot(saga.id))!.outbox.filter(
        message => message.command === "buy_btc"
      )
    ).toHaveLength(1);
  });
  it("criação repetida preserva o intent e não duplica evento inicial", async () => {
    const { instance, saga } = await created();
    const again = await instance.create({
      ownerUserId: saga.ownerUserId,
      idempotencyKey: saga.idempotencyKey,
      amountCents: saga.amountCents,
      recipient: saga.recipient,
    });
    expect(again.id).toBe(saga.id);
    expect((await store.snapshot(saga.id))!.events).toHaveLength(1);
    await expect(
      instance.create({
        ownerUserId: saga.ownerUserId,
        idempotencyKey: saga.idempotencyKey,
        amountCents: "100001",
        recipient: saga.recipient,
      })
    ).rejects.toThrow("IDEMPOTENCIA_DIVERGENTE");
  });
});
