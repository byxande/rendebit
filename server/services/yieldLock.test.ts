import { describe, expect, it } from "vitest";
import {
  YIELD_LOCK_PERIOD_MS,
  calculateYieldExitAssessment,
  getYieldMaturityAt,
  isYieldMatured,
} from "../../shared/yieldLock";

const start = new Date("2026-01-01T12:00:00.000Z");
const maturity = new Date(start.getTime() + YIELD_LOCK_PERIOD_MS);

function assess(input: Partial<Parameters<typeof calculateYieldExitAssessment>[0]> = {}) {
  return calculateYieldExitAssessment({
    positions: [{ id: 1, btcAmount: "0.05000000", settledAt: start, status: "settled" }],
    redemptions: [],
    priorAllocations: [],
    accruals: [{ purchaseId: 1, amountBtc: "0.00200000", direction: "credit" }],
    now: new Date(start.getTime() + 10 * 24 * 60 * 60 * 1000),
    ...input,
  });
}

describe("política de lock de 90 dias por aporte", () => {
  it("define o vencimento a partir da ativação confirmada do lote", () => {
    expect(getYieldMaturityAt(start)?.toISOString()).toBe(maturity.toISOString());
  });

  it("considera imaturo um milissegundo antes do prazo e maduro exatamente no limite", () => {
    expect(isYieldMatured(start, new Date(maturity.getTime() - 1))).toBe(false);
    expect(isYieldMatured(start, maturity)).toBe(true);
    expect(isYieldMatured(start, new Date(maturity.getTime() + 1))).toBe(true);
  });

  it("não confunde principal resgatável antecipadamente com rendimento liberado", () => {
    const result = assess();
    expect(result.availableBtc).toBe("0.05000000");
    expect(result.redeemableWithoutForfeitureBtc).toBe("0.00000000");
    expect(result.earlyExitPrincipalBtc).toBe("0.05000000");
    expect(result.nextMaturityAt?.toISOString()).toBe(maturity.toISOString());
  });

  it("permite resgate antecipado do principal e elimina todo o rendimento acumulado do lote", () => {
    const result = assess({ requestedBtc: "0.01000000" });
    expect(result.allocations).toEqual([
      {
        purchaseId: 1,
        principalBtcAmount: "0.01000000",
        yieldBtcAmount: "0.00000000",
        forfeitedYieldBtcAmount: "0.00200000",
        earlyExit: true,
        maturityAt: maturity,
      },
    ]);
    expect(result.earlyExitBtcAmount).toBe("0.01000000");
    expect(result.yieldForfeitedBtc).toBe("0.00200000");
  });

  it("não inclui rendimento ainda não vencido no principal solicitado", () => {
    const result = assess({ requestedBtc: "0.01000000" });
    expect(result.allocations[0]?.principalBtcAmount).toBe("0.01000000");
    expect(result.allocations[0]?.yieldBtcAmount).toBe("0.00000000");
  });

  it("reserva a parcela antecipada enquanto um resgate está em processamento", () => {
    const position = { id: 1, btcAmount: "0.05000000", settledAt: start, status: "settled" };
    const allocations = [{
      redemptionId: 9,
      purchaseId: 1,
      principalBtcAmount: "0.01000000",
      yieldBtcAmount: "0.00000000",
      forfeitedYieldBtcAmount: "0.00200000",
    }];
    const result = assess({
      positions: [position],
      redemptions: [{ id: 9, btcAmount: "0.01000000", status: "processing", requestedAt: start }],
      priorAllocations: allocations,
      requestedBtc: undefined,
    });
    expect(result.availableBtc).toBe("0.04000000");
  });

  it("devolve a reserva e o rendimento se o resgate anterior falhou", () => {
    const result = assess({
      redemptions: [{ id: 9, btcAmount: "0.01000000", status: "failed", requestedAt: start }],
      priorAllocations: [{
        redemptionId: 9,
        purchaseId: 1,
        principalBtcAmount: "0.01000000",
        yieldBtcAmount: "0.00000000",
        forfeitedYieldBtcAmount: "0.00200000",
      }],
      requestedBtc: undefined,
    });
    expect(result.availableBtc).toBe("0.05000000");
  });

  it("libera principal e rendimento no instante do vencimento e não aplica penalidade", () => {
    const result = assess({ now: maturity, requestedBtc: "0.05200000" });
    expect(result.availableBtc).toBe("0.05200000");
    expect(result.redeemableWithoutForfeitureBtc).toBe("0.05200000");
    expect(result.earlyExit).toBe(false);
    expect(result.yieldForfeitedBtc).toBe("0.00000000");
    expect(result.allocations).toEqual([
      {
        purchaseId: 1,
        principalBtcAmount: "0.05000000",
        yieldBtcAmount: "0.00200000",
        forfeitedYieldBtcAmount: "0.00000000",
        earlyExit: false,
        maturityAt: maturity,
      },
    ]);
  });

  it("aloca primeiro o lote mais antigo e destaca apenas o lote ainda em prazo", () => {
    const youngerStart = new Date(start.getTime() + 30 * 24 * 60 * 60 * 1000);
    const result = assess({
      positions: [
        { id: 2, btcAmount: "0.03000000", settledAt: youngerStart, status: "settled" },
        { id: 1, btcAmount: "0.02000000", settledAt: start, status: "settled" },
      ],
      accruals: [
        { purchaseId: 1, amountBtc: "0.00100000", direction: "credit" },
        { purchaseId: 2, amountBtc: "0.00150000", direction: "credit" },
      ],
      now: maturity,
      requestedBtc: "0.02500000",
    });
    expect(result.allocations.map(item => [item.purchaseId, item.principalBtcAmount, item.yieldBtcAmount])).toEqual([
      [1, "0.02000000", "0.00100000"],
      [2, "0.00400000", "0.00000000"],
    ]);
    expect(result.earlyExit).toBe(true);
    expect(result.yieldForfeitedBtc).toBe("0.00150000");
  });

  it("ignora lotes ainda não confirmados e não libera rendimento sem uma data confiável", () => {
    const result = assess({
      positions: [
        { id: 1, btcAmount: "0.05000000", settledAt: null, status: "settled" },
        { id: 2, btcAmount: "0.02000000", settledAt: start, status: "processing" },
      ],
      requestedBtc: "0.01000000",
    });
    expect(result.earlyExit).toBe(true);
    expect(result.yieldForfeitedBtc).toBe("0.00200000");
    expect(result.allocations[0]?.maturityAt).toBeNull();
  });

  it("rejeita quantidade maior que o principal resgatável, sem vender juros não vencidos", () => {
    expect(() => assess({ requestedBtc: "0.05200000" })).toThrow("Saldo disponível insuficiente");
  });

  it("usa precisão de satoshis e não arredonda a alocação em ponto flutuante", () => {
    const result = assess({ requestedBtc: "0.00000003" });
    expect(result.allocations[0]?.principalBtcAmount).toBe("0.00000003");
    expect(result.yieldForfeitedBtc).toBe("0.00200000");
  });
});
