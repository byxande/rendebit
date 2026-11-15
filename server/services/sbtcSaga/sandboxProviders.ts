import { createHash } from "node:crypto";
import {
  SagaError,
  SANDBOX_BTC_PRICE_CENTS,
  SANDBOX_BRIDGE_FEE_SATS,
  SATS_PER_BTC,
  type Saga,
  type SagaCommand,
} from "./model";

export type PaymentReceipt = {
  id: string;
  externalReference: string;
  currency: "BRL";
  amountCents: string;
  status: "pending" | "approved" | "rejected";
  liveMode: false;
  method: "pix";
};
export type LiquidityReceipt = {
  orderId: string;
  btcSats: string;
  amountCents: string;
  simulated: true;
};
export type DepositReceipt = {
  depositId: string;
  bitcoinTxId: string;
  btcSats: string;
  recipient: string;
  simulated: true;
};
export type MintReceipt = {
  status: "pending" | "confirmed";
  depositId: string;
  mintTxId: string;
  recipient: string;
  sbtcSats: string;
  asset: "sBTC";
  contract: "sandbox.sbtc-token";
  network: "sandbox";
  simulated: true;
};
export interface SagaProviders {
  readonly mode: "sandbox";
  verifyPix(saga: Saga, operationKey: string): Promise<PaymentReceipt>;
  buyBtc(saga: Saga, operationKey: string): Promise<LiquidityReceipt>;
  submitDeposit(saga: Saga, operationKey: string): Promise<DepositReceipt>;
  verifyMint(saga: Saga, operationKey: string): Promise<MintReceipt>;
}
export type FailureKind = "retryable" | "uncertain" | "permanent";
const txId = (key: string) =>
  `sandbox:${createHash("sha256").update(key).digest("hex")}`;

/** Não usa HTTP, wallet, Binance, Mercado Pago nem signers. Não é prova on-chain.
 * O recibo de cada efeito é preservado ANTES da possível falha de resposta.
 * Os testes usam a mesma instância como provedor independente do worker/banco.
 */
export class DeterministicSandboxProviders implements SagaProviders {
  readonly mode = "sandbox" as const;
  readonly calls: SagaCommand[] = [];
  readonly effects = new Map<string, unknown>();
  private failures = new Map<
    SagaCommand,
    { kind: FailureKind; afterEffect: boolean }[]
  >();
  private pending = new Map<SagaCommand, number>();
  private rejectedPayments = new Set<string>();

  failNext(command: SagaCommand, kind: FailureKind, afterEffect = false) {
    const queue = this.failures.get(command) ?? [];
    queue.push({ kind, afterEffect });
    this.failures.set(command, queue);
  }
  pendingFor(command: "verify_pix" | "verify_mint", attempts: number) {
    this.pending.set(command, attempts);
  }
  rejectPayment(sagaId: string) {
    this.rejectedPayments.add(sagaId);
  }
  private isPending(command: SagaCommand) {
    const count = this.pending.get(command) ?? 0;
    if (count > 0) {
      this.pending.set(command, count - 1);
      return true;
    }
    return false;
  }
  private async call<T>(
    command: SagaCommand,
    key: string,
    build: () => T,
    sideEffect = false
  ): Promise<T> {
    this.calls.push(command);
    // Uma consulta de recuperação nunca submete novamente um efeito já identificado.
    if (sideEffect && this.effects.has(key)) return this.effects.get(key) as T;
    const failure = this.failures.get(command)?.shift();
    if (failure && !failure.afterEffect)
      throw new SagaError(
        `SANDBOX_${command.toUpperCase()}_FALHOU`,
        failure.kind
      );
    const result = build();
    if (sideEffect) this.effects.set(key, result);
    if (failure)
      throw new SagaError(
        `SANDBOX_${command.toUpperCase()}_RESPOSTA_PERDIDA`,
        failure.kind
      );
    return result;
  }
  verifyPix(saga: Saga, key: string) {
    return this.call<PaymentReceipt>("verify_pix", key, () => ({
      id: saga.paymentId,
      externalReference: saga.id,
      currency: "BRL",
      amountCents: saga.amountCents,
      status: this.rejectedPayments.has(saga.id)
        ? "rejected"
        : this.isPending("verify_pix")
          ? "pending"
          : "approved",
      liveMode: false,
      method: "pix",
    }));
  }
  buyBtc(saga: Saga, key: string) {
    return this.call<LiquidityReceipt>(
      "buy_btc",
      key,
      () => {
        // Preço fixo de teste: R$ 400.000/BTC. Inteiros, sem arredondamento float.
        const btcSats =
          (BigInt(saga.amountCents) * SATS_PER_BTC) / SANDBOX_BTC_PRICE_CENTS;
        if (btcSats <= SANDBOX_BRIDGE_FEE_SATS)
          throw new SagaError(
            "VALOR_INSUFICIENTE_PARA_TAXA_SIMULADA",
            "permanent"
          );
        return {
          orderId: `sandbox-order:${saga.id}`,
          btcSats: btcSats.toString(),
          amountCents: saga.amountCents,
          simulated: true,
        };
      },
      true
    );
  }
  submitDeposit(saga: Saga, key: string) {
    return this.call<DepositReceipt>(
      "submit_deposit",
      key,
      () => ({
        depositId: `sandbox-deposit:${saga.id}`,
        bitcoinTxId: txId(key),
        btcSats: saga.btcSats!,
        recipient: saga.recipient,
        simulated: true,
      }),
      true
    );
  }
  verifyMint(saga: Saga, key: string) {
    return this.call<MintReceipt>("verify_mint", key, () => ({
      status: this.isPending("verify_mint") ? "pending" : "confirmed",
      depositId: saga.depositId!,
      mintTxId: txId(key),
      recipient: saga.recipient,
      sbtcSats: (BigInt(saga.btcSats!) - SANDBOX_BRIDGE_FEE_SATS).toString(),
      asset: "sBTC",
      contract: "sandbox.sbtc-token",
      network: "sandbox",
      simulated: true,
    }));
  }
}
