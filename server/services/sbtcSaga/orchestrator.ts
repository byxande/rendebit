import { createHash, randomUUID } from "node:crypto";
import { verifyMercadoPagoWebhookSignature } from "../../providers/mercadoPago";
import {
  assertSagaInput,
  expectedStates,
  LeaseLostError,
  SagaError,
  SANDBOX_BRIDGE_FEE_SATS,
  type Commit,
  type Outbox,
  type Saga,
  type SagaStore,
} from "./model";
import type { SagaProviders } from "./sandboxProviders";

type Clock = () => number;
export type SandboxWebhook = {
  sagaId: string;
  dataId: string;
  requestId: string;
  signature: string;
  notificationId: string;
};
export class SandboxSbtcOrchestrator {
  constructor(
    private store: SagaStore,
    private providers: SagaProviders,
    private options: {
      now?: Clock;
      id?: () => string;
      webhookSecret: string;
      leaseMs?: number;
      maxAttempts?: number;
      retryBaseMs?: number;
    }
  ) {
    if (providers.mode !== "sandbox")
      throw new SagaError("PRODUCAO_BLOQUEADA", "permanent");
    if (!options.webhookSecret)
      throw new SagaError("SEGREDO_WEBHOOK_SANDBOX_AUSENTE", "permanent");
  }
  private now() {
    return (this.options.now ?? Date.now)();
  }
  private id() {
    return (this.options.id ?? randomUUID)();
  }
  async create(input: {
    ownerUserId: number;
    idempotencyKey: string;
    amountCents: string;
    recipient: string;
  }) {
    assertSagaInput(input.amountCents, input.recipient, input.idempotencyKey);
    if (!Number.isSafeInteger(input.ownerUserId) || input.ownerUserId <= 0)
      throw new SagaError("USUARIO_INVALIDO", "permanent");
    const id = this.id();
    const now = this.now();
    const saga: Saga = {
      ...input,
      id,
      mode: "sandbox",
      state: "pix_pending",
      version: 0,
      paymentId: `sandbox-pix-${id}`,
      btcSats: null,
      depositId: null,
      sbtcSats: null,
      mintTxId: null,
      lastError: null,
      createdAtMs: now,
      updatedAtMs: now,
    };
    return this.store.create(saga);
  }
  async receiveWebhook(input: SandboxWebhook) {
    // A assinatura MP autentica data.id, request-id e ts, NÃO o status/valor do corpo.
    // Por isso o worker consulta o provedor; nenhum campo financeiro vem do webhook.
    if (
      !verifyMercadoPagoWebhookSignature({
        signature: input.signature,
        requestId: input.requestId,
        dataId: input.dataId,
        secret: this.options.webhookSecret,
      })
    )
      throw new SagaError("ASSINATURA_WEBHOOK_INVALIDA", "permanent");
    const ts = input.signature
      .split(",")
      .map(v => v.trim())
      .find(v => v.startsWith("ts="))
      ?.slice(3);
    if (!ts || !/^\d{10,13}$/.test(ts))
      throw new SagaError("TIMESTAMP_WEBHOOK_INVALIDO", "permanent");
    const stamp = Number(ts) * (ts.length <= 10 ? 1000 : 1);
    if (Math.abs(this.now() - stamp) > 300_000)
      throw new SagaError("WEBHOOK_FORA_DA_JANELA", "permanent");
    if (
      !/^[A-Za-z0-9_.:-]{1,100}$/.test(input.notificationId) ||
      !/^[A-Za-z0-9_.:-]{1,100}$/.test(input.requestId)
    )
      throw new SagaError("REFERENCIA_WEBHOOK_INVALIDA", "permanent");
    const snapshot = await this.store.snapshot(input.sagaId);
    if (!snapshot || snapshot.saga.paymentId !== input.dataId)
      throw new SagaError("PAGAMENTO_NAO_PERTENCE_A_SAGA", "permanent");
    const accepted = await this.store.acceptNotification(
      input.sagaId,
      {
        id: `mp:${input.dataId}`,
        sagaId: input.sagaId,
        paymentId: input.dataId,
        notificationId: input.notificationId,
        payloadHash: createHash("sha256")
          .update(`${input.dataId}:${input.notificationId}`)
          .digest("hex"),
        receivedAtMs: this.now(),
      },
      this.now()
    );
    return { accepted, duplicate: !accepted };
  }
  async runOne(sagaId: string) {
    const job = await this.store.claim(
      sagaId,
      this.id(),
      this.now(),
      this.options.leaseMs ?? 60_000
    );
    if (!job) return "idle" as const;
    const snapshot = await this.store.snapshot(sagaId);
    if (!snapshot) throw new SagaError("SAGA_AUSENTE", "permanent");
    const saga = snapshot.saga;
    let change: Commit;
    try {
      change = await this.execute(saga, job);
    } catch (error) {
      // Nunca persiste a mensagem livre de um provider: ela pode conter dados/segredos.
      const failure =
        error instanceof SagaError
          ? error
          : new SagaError("RESPOSTA_DO_PROVEDOR_INCERTA", "uncertain");
      try {
        if (
          failure.kind === "retryable" &&
          job.attempts < (this.options.maxAttempts ?? 4)
        ) {
          const delay =
            (this.options.retryBaseMs ?? 1_000) * 2 ** (job.attempts - 1);
          await this.store.retry(job, failure.code, this.now(), delay);
          return "retry_scheduled" as const;
        }
        await this.store.reconcile(job, failure.code, this.now());
        return "needs_reconciliation" as const;
      } catch (storageError) {
        if (storageError instanceof LeaseLostError)
          return "lease_lost" as const;
        throw storageError;
      }
    }
    // Falha de commit é diferente de falha do provider. Não chama outro provider/rollback financeiro.
    // Após crash, o lease expira; usa a MESMA operationKey e recupera o recibo antes de reexecutar.
    try {
      await this.store.commit(job, change, this.now());
      return "processed" as const;
    } catch (error) {
      if (error instanceof LeaseLostError) return "lease_lost" as const;
      throw error;
    }
  }
  async drain(sagaId: string, maxSteps = 8) {
    if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 20)
      throw new SagaError("LIMITE_DE_PASSOS_INVALIDO", "permanent");
    const results: string[] = [];
    for (let i = 0; i < maxSteps; i++) {
      const result = await this.runOne(sagaId);
      results.push(result);
      if (result !== "processed") break;
    }
    return results;
  }
  private async execute(saga: Saga, job: Outbox): Promise<Commit> {
    if (this.providers.mode !== "sandbox" || saga.mode !== "sandbox")
      throw new SagaError("PRODUCAO_BLOQUEADA", "permanent");
    if (saga.state !== expectedStates[job.command])
      throw new SagaError("TRANSICAO_INVALIDA", "permanent");
    const key = `${saga.id}:${job.command}`;
    switch (job.command) {
      case "verify_pix": {
        const receipt = await this.providers.verifyPix(saga, key);
        if (
          receipt.liveMode !== false ||
          receipt.id !== saga.paymentId ||
          receipt.externalReference !== saga.id ||
          receipt.currency !== "BRL" ||
          receipt.method !== "pix" ||
          receipt.amountCents !== saga.amountCents
        )
          throw new SagaError("RECIBO_PIX_DIVERGENTE", "permanent");
        if (receipt.status === "pending")
          throw new SagaError("PIX_AINDA_PENDENTE", "retryable");
        if (receipt.status !== "approved")
          throw new SagaError("PIX_NAO_APROVADO", "permanent");
        return {
          state: "pix_confirmed",
          next: "buy_btc",
          event: { type: "pix.confirmed", payload: JSON.stringify(receipt) },
        };
      }
      case "buy_btc": {
        const receipt = await this.providers.buyBtc(saga, key);
        if (
          receipt.simulated !== true ||
          receipt.amountCents !== saga.amountCents ||
          !positiveInteger(receipt.btcSats) ||
          !receipt.orderId
        )
          throw new SagaError("RECIBO_LIQUIDEZ_DIVERGENTE", "permanent");
        return {
          state: "btc_liquidity_simulated",
          patch: { btcSats: receipt.btcSats },
          next: "submit_deposit",
          event: {
            type: "btc.liquidity.simulated",
            payload: JSON.stringify(receipt),
          },
        };
      }
      case "submit_deposit": {
        const receipt = await this.providers.submitDeposit(saga, key);
        if (
          receipt.simulated !== true ||
          receipt.recipient !== saga.recipient ||
          receipt.btcSats !== saga.btcSats ||
          !receipt.depositId ||
          !receipt.bitcoinTxId.startsWith("sandbox:")
        )
          throw new SagaError("RECIBO_DEPOSITO_DIVERGENTE", "permanent");
        return {
          state: "sbtc_deposit_pending",
          patch: { depositId: receipt.depositId },
          next: "verify_mint",
          event: {
            type: "sbtc.deposit.simulated",
            payload: JSON.stringify(receipt),
          },
        };
      }
      case "verify_mint": {
        const receipt = await this.providers.verifyMint(saga, key);
        if (
          receipt.simulated !== true ||
          receipt.network !== "sandbox" ||
          receipt.asset !== "sBTC" ||
          receipt.contract !== "sandbox.sbtc-token" ||
          receipt.depositId !== saga.depositId ||
          receipt.recipient !== saga.recipient ||
          !positiveInteger(receipt.sbtcSats) ||
          !saga.btcSats ||
          BigInt(receipt.sbtcSats) !==
            BigInt(saga.btcSats) - SANDBOX_BRIDGE_FEE_SATS ||
          !receipt.mintTxId.startsWith("sandbox:")
        )
          throw new SagaError("EVIDENCIA_MINT_DIVERGENTE", "permanent");
        if (receipt.status === "pending")
          throw new SagaError("MINT_AINDA_PENDENTE", "retryable");
        if (receipt.status !== "confirmed")
          throw new SagaError("MINT_NAO_CONFIRMADO", "permanent");
        return {
          state: "sbtc_mint_confirmed",
          patch: { sbtcSats: receipt.sbtcSats, mintTxId: receipt.mintTxId },
          event: {
            type: "sbtc.mint.simulated_confirmed",
            payload: JSON.stringify(receipt),
          },
        };
      }
    }
  }
}
function positiveInteger(value: string) {
  return /^[1-9]\d{0,29}$/.test(value);
}
