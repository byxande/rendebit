import { createHmac } from "node:crypto";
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
  type Snapshot,
} from "./model";
import type { SandboxWebhook } from "./orchestrator";

const copy = <T>(value: T): T => structuredClone(value);
/** Double de armazenamento. Publica uma cópia somente no commit inteiro.
 * Os testes MySQL separados verificam locks, índices únicos e rollback do adapter real.
 */
export class MemorySagaStore implements SagaStore {
  private rows = new Map<string, Snapshot>();
  failNextCommit = false;
  failNextInbox = false;
  async create(candidate: Saga) {
    const existing = Array.from(this.rows.values()).find(
      row =>
        row.saga.ownerUserId === candidate.ownerUserId &&
        row.saga.idempotencyKey === candidate.idempotencyKey
    );
    if (existing) {
      assertSameIntent(existing.saga, candidate);
      return copy(existing.saga);
    }
    this.rows.set(candidate.id, {
      saga: copy(candidate),
      outbox: [],
      inbox: [],
      events: [
        {
          id: `${candidate.id}:created`,
          sagaId: candidate.id,
          type: "saga.created",
          payload: JSON.stringify({ simulated: true, mode: "sandbox" }),
          createdAtMs: candidate.createdAtMs,
        },
      ],
    });
    return copy(candidate);
  }
  async snapshot(id: string) {
    return this.rows.has(id) ? copy(this.rows.get(id)!) : null;
  }
  async acceptNotification(sagaId: string, message: Inbox, now: number) {
    const row = copy(this.rows.get(sagaId)!);
    if (
      !row ||
      row.saga.paymentId !== message.paymentId ||
      message.sagaId !== sagaId
    )
      throw new SagaError("PAGAMENTO_NAO_PERTENCE_A_SAGA", "permanent");
    if (row.inbox.some(entry => entry.id === message.id)) return false;
    row.inbox.push(copy(message));
    row.events.push({
      id: `${sagaId}:webhook`,
      sagaId,
      type: "pix.webhook.received",
      payload: JSON.stringify({
        paymentId: message.paymentId,
        signatureVerified: true,
      }),
      createdAtMs: now,
    });
    if (row.saga.state === "pix_pending")
      row.outbox.push(makeOutbox(sagaId, "verify_pix", now));
    if (this.failNextInbox) {
      this.failNextInbox = false;
      throw new Error("Falha de banco antes do commit inbox.");
    }
    this.rows.set(sagaId, row);
    return true;
  }
  async claim(sagaId: string, token: string, now: number, leaseMs: number) {
    const row = this.rows.get(sagaId);
    const job = row?.outbox.find(
      entry =>
        (entry.status === "ready" && entry.availableAtMs <= now) ||
        (entry.status === "leased" &&
          entry.leaseUntilMs !== null &&
          entry.leaseUntilMs <= now)
    );
    if (!job) return null;
    Object.assign(job, {
      status: "leased",
      attempts: job.attempts + 1,
      leaseToken: token,
      leaseUntilMs: now + leaseMs,
    });
    return copy(job);
  }
  private locked(job: Outbox, now: number) {
    const row = copy(this.rows.get(job.sagaId)!);
    const current = row?.outbox.find(entry => entry.id === job.id);
    if (
      !current ||
      current.status !== "leased" ||
      current.leaseToken !== job.leaseToken ||
      current.leaseUntilMs === null ||
      current.leaseUntilMs <= now
    )
      throw new LeaseLostError("Lease perdido.");
    return { row, current };
  }
  async commit(job: Outbox, change: Commit, now: number) {
    const { row, current } = this.locked(job, now);
    assertCommit(row.saga, job, change);
    Object.assign(row.saga, change.patch, {
      state: change.state,
      version: row.saga.version + 1,
      updatedAtMs: now,
      lastError: null,
    });
    row.events.push({
      id: `${job.id}:completed`,
      sagaId: job.sagaId,
      type: change.event.type,
      payload: change.event.payload,
      createdAtMs: now,
    });
    Object.assign(current, {
      status: "done",
      leaseToken: null,
      leaseUntilMs: null,
      lastError: null,
    });
    if (change.next) row.outbox.push(makeOutbox(job.sagaId, change.next, now));
    if (this.failNextCommit) {
      this.failNextCommit = false;
      throw new Error("Falha de banco antes do commit da transição.");
    }
    this.rows.set(job.sagaId, row);
  }
  async retry(job: Outbox, code: string, now: number, delayMs: number) {
    const { row, current } = this.locked(job, now);
    Object.assign(current, {
      status: "ready",
      availableAtMs: now + delayMs,
      lastError: code,
      leaseToken: null,
      leaseUntilMs: null,
    });
    Object.assign(row.saga, { lastError: code, updatedAtMs: now });
    row.events.push({
      id: `${job.id}:retry:${job.attempts}`,
      sagaId: job.sagaId,
      type: "step.retry_scheduled",
      payload: JSON.stringify({
        command: job.command,
        attempt: job.attempts,
        code,
        delayMs,
      }),
      createdAtMs: now,
    });
    this.rows.set(job.sagaId, row);
  }
  async reconcile(job: Outbox, code: string, now: number) {
    const { row, current } = this.locked(job, now);
    const previousState = row.saga.state;
    Object.assign(current, {
      status: "dead",
      lastError: code,
      leaseToken: null,
      leaseUntilMs: null,
    });
    Object.assign(row.saga, {
      state: "needs_reconciliation",
      lastError: code,
      version: row.saga.version + 1,
      updatedAtMs: now,
    });
    row.events.push({
      id: `${job.id}:reconciliation`,
      sagaId: job.sagaId,
      type: "saga.needs_reconciliation",
      payload: JSON.stringify({ command: job.command, previousState, code }),
      createdAtMs: now,
    });
    this.rows.set(job.sagaId, row);
  }
}

export function signedSandboxNotification(
  saga: Saga,
  secret: string,
  now: number,
  notificationId = "notification-001"
): SandboxWebhook {
  const requestId = "sandbox-request-001";
  const ts = Math.floor(now / 1000).toString();
  const manifest = `id:${saga.paymentId.toLowerCase()};request-id:${requestId};ts:${ts};`;
  const signature = createHmac("sha256", secret).update(manifest).digest("hex");
  return {
    sagaId: saga.id,
    dataId: saga.paymentId,
    requestId,
    notificationId,
    signature: `ts=${ts},v1=${signature}`,
  };
}
