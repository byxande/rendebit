import { c32addressDecode, versions } from "c32check";

export const SANDBOX_BTC_PRICE_CENTS = BigInt(40_000_000);
export const SANDBOX_BRIDGE_FEE_SATS = BigInt(1000);
export const SATS_PER_BTC = BigInt(100_000_000);

export const sagaStates = [
  "pix_pending",
  "pix_confirmed",
  "btc_liquidity_simulated",
  "sbtc_deposit_pending",
  "sbtc_mint_confirmed",
  "needs_reconciliation",
] as const;
export type SagaState = (typeof sagaStates)[number];
export const sagaCommands = [
  "verify_pix",
  "buy_btc",
  "submit_deposit",
  "verify_mint",
] as const;
export type SagaCommand = (typeof sagaCommands)[number];
export type Saga = {
  id: string;
  ownerUserId: number;
  idempotencyKey: string;
  mode: "sandbox";
  recipient: string;
  amountCents: string;
  paymentId: string;
  state: SagaState;
  version: number;
  btcSats: string | null;
  depositId: string | null;
  sbtcSats: string | null;
  mintTxId: string | null;
  lastError: string | null;
  createdAtMs: number;
  updatedAtMs: number;
};
export type Outbox = {
  id: string;
  sagaId: string;
  command: SagaCommand;
  status: "ready" | "leased" | "done" | "dead";
  attempts: number;
  availableAtMs: number;
  leaseUntilMs: number | null;
  leaseToken: string | null;
  lastError: string | null;
};
export type SagaEvent = {
  id: string;
  sagaId: string;
  type: string;
  payload: string;
  createdAtMs: number;
};
export type Inbox = {
  id: string;
  sagaId: string;
  paymentId: string;
  notificationId: string;
  payloadHash: string;
  receivedAtMs: number;
};
export type Snapshot = {
  saga: Saga;
  outbox: Outbox[];
  events: SagaEvent[];
  inbox: Inbox[];
};
export type Commit = {
  state: SagaState;
  patch?: Partial<
    Pick<Saga, "btcSats" | "depositId" | "sbtcSats" | "mintTxId">
  >;
  next?: SagaCommand;
  event: { type: string; payload: string };
};

export class SagaError extends Error {
  constructor(
    public code: string,
    public kind: "retryable" | "uncertain" | "permanent"
  ) {
    super(code);
    this.name = "SagaError";
  }
}
export class LeaseLostError extends Error {}

export const expectedStates: Record<SagaCommand, SagaState> = {
  verify_pix: "pix_pending",
  buy_btc: "pix_confirmed",
  submit_deposit: "btc_liquidity_simulated",
  verify_mint: "sbtc_deposit_pending",
};
export const nextStates: Record<SagaCommand, SagaState> = {
  verify_pix: "pix_confirmed",
  buy_btc: "btc_liquidity_simulated",
  submit_deposit: "sbtc_deposit_pending",
  verify_mint: "sbtc_mint_confirmed",
};
export const nextCommands: Partial<Record<SagaCommand, SagaCommand>> = {
  verify_pix: "buy_btc",
  buy_btc: "submit_deposit",
  submit_deposit: "verify_mint",
};

export function assertTestnetRecipient(address: string) {
  let version: number;
  try {
    [version] = c32addressDecode(address);
  } catch {
    throw new SagaError("DESTINO_STACKS_INVALIDO", "permanent");
  }
  if (version !== versions.testnet.p2pkh && version !== versions.testnet.p2sh)
    throw new SagaError("MAINNET_BLOQUEADA", "permanent");
}
export function assertSagaInput(
  amountCents: string,
  recipient: string,
  key: string
) {
  if (!/^[1-9]\d{0,8}$/.test(amountCents))
    throw new SagaError("VALOR_EM_CENTAVOS_INVALIDO", "permanent");
  if (
    (BigInt(amountCents) * SATS_PER_BTC) / SANDBOX_BTC_PRICE_CENTS <=
    SANDBOX_BRIDGE_FEE_SATS
  )
    throw new SagaError("VALOR_INSUFICIENTE_PARA_TAXA_SIMULADA", "permanent");
  if (!/^[A-Za-z0-9_.:-]{8,100}$/.test(key))
    throw new SagaError("CHAVE_IDEMPOTENTE_INVALIDA", "permanent");
  assertTestnetRecipient(recipient);
}
export function assertSameIntent(existing: Saga, candidate: Saga) {
  if (
    existing.ownerUserId !== candidate.ownerUserId ||
    existing.amountCents !== candidate.amountCents ||
    existing.recipient !== candidate.recipient ||
    existing.mode !== candidate.mode
  )
    throw new SagaError("IDEMPOTENCIA_DIVERGENTE", "permanent");
}
export function assertCommit(saga: Saga, job: Outbox, change: Commit) {
  if (saga.mode !== "sandbox")
    throw new SagaError("PRODUCAO_BLOQUEADA", "permanent");
  if (
    saga.state !== expectedStates[job.command] ||
    change.state !== nextStates[job.command] ||
    change.next !== nextCommands[job.command]
  )
    throw new SagaError("TRANSICAO_INVALIDA", "permanent");
}
export function makeOutbox(
  sagaId: string,
  command: SagaCommand,
  now: number
): Outbox {
  return {
    id: `${sagaId}:${command}`,
    sagaId,
    command,
    status: "ready",
    attempts: 0,
    availableAtMs: now,
    leaseUntilMs: null,
    leaseToken: null,
    lastError: null,
  };
}

// Implementações devem tornar criação/inbox/commit/retry/reconciliação transacionais.
// Uma transição + evento + conclusão da mensagem + próxima mensagem são um único commit.
export interface SagaStore {
  create(saga: Saga): Promise<Saga>;
  acceptNotification(
    sagaId: string,
    inbox: Inbox,
    now: number
  ): Promise<boolean>;
  snapshot(sagaId: string): Promise<Snapshot | null>;
  claim(
    sagaId: string,
    token: string,
    now: number,
    leaseMs: number
  ): Promise<Outbox | null>;
  commit(job: Outbox, change: Commit, now: number): Promise<void>;
  retry(job: Outbox, code: string, now: number, delayMs: number): Promise<void>;
  reconcile(job: Outbox, code: string, now: number): Promise<void>;
}
