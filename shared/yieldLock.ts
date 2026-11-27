export const YIELD_LOCK_PERIOD_DAYS = 90;
export const YIELD_LOCK_PERIOD_MS = YIELD_LOCK_PERIOD_DAYS * 24 * 60 * 60 * 1000;

const SATS_PER_BTC = BigInt(100_000_000);
const ZERO = BigInt(0);

type BtcAmount = string | number;

export type YieldLockPosition = {
  id: number;
  btcAmount: BtcAmount;
  settledAt: Date | string | null;
  status: string;
};

export type YieldLockRedemption = {
  id: number;
  btcAmount: BtcAmount;
  status: string;
  requestedAt: Date | string;
};

export type YieldPositionAllocation = {
  redemptionId: number;
  purchaseId: number;
  principalBtcAmount: BtcAmount;
  yieldBtcAmount: BtcAmount;
  forfeitedYieldBtcAmount: BtcAmount;
};

export type YieldAccrual = {
  purchaseId: number;
  amountBtc: BtcAmount;
  direction: "credit" | "debit";
};

export type YieldExitAllocation = {
  purchaseId: number;
  principalBtcAmount: string;
  yieldBtcAmount: string;
  forfeitedYieldBtcAmount: string;
  earlyExit: boolean;
  maturityAt: Date | null;
};

export type YieldExitAssessment = {
  availableBtc: string;
  redeemableWithoutForfeitureBtc: string;
  earlyExitPrincipalBtc: string;
  earlyExit: boolean;
  earlyExitBtcAmount: string;
  yieldForfeitedBtc: string;
  nextMaturityAt: Date | null;
  allocations: YieldExitAllocation[];
};

function toSats(value: BtcAmount): bigint {
  const normalized = typeof value === "number" ? value.toFixed(8) : value.trim();
  const match = normalized.match(/^(\d+)(?:\.(\d{1,8}))?$/);
  if (!match) throw new Error(`Quantidade BTC inválida: ${normalized}`);
  return (
    BigInt(match[1]) * SATS_PER_BTC +
    BigInt((match[2] ?? "").padEnd(8, "0"))
  );
}

function fromSats(value: bigint): string {
  const whole = value / SATS_PER_BTC;
  const fraction = (value % SATS_PER_BTC).toString().padStart(8, "0");
  return `${whole}.${fraction}`;
}

function timestamp(value: Date | string | number | null | undefined): number | null {
  if (value == null) return null;
  const result = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(result) ? result : null;
}

export function getYieldMaturityAt(
  settledAt: Date | string | number | null | undefined
): Date | null {
  const start = timestamp(settledAt);
  return start === null ? null : new Date(start + YIELD_LOCK_PERIOD_MS);
}

export function isYieldMatured(
  settledAt: Date | string | number | null | undefined,
  now: Date | string | number = Date.now()
): boolean {
  const maturity = getYieldMaturityAt(settledAt)?.getTime();
  const current = timestamp(now);
  return maturity !== undefined && maturity !== null && current !== null && maturity <= current;
}

/**
 * Calculates a FIFO exit against per-purchase lots. Principal can be requested
 * early, but doing so forfeits all unspent yield accrued to each early-exited
 * lot. Yield becomes redeemable only once that lot reaches 90 full days.
 * Amounts use satoshi precision to avoid floating-point allocation errors.
 */
export function calculateYieldExitAssessment(input: {
  positions: YieldLockPosition[];
  redemptions: YieldLockRedemption[];
  priorAllocations: YieldPositionAllocation[];
  accruals: YieldAccrual[];
  requestedBtc?: BtcAmount;
  now?: Date | string | number;
}): YieldExitAssessment {
  const now = timestamp(input.now ?? Date.now());
  if (now === null) throw new Error("Horário de referência inválido.");

  const lots = input.positions
    .filter(position => position.status === "settled")
    .map(position => ({
      id: position.id,
      remainingPrincipalSats: toSats(position.btcAmount),
      remainingYieldSats: ZERO,
      settledAt: timestamp(position.settledAt),
    }))
    .sort((a, b) => {
      if (a.settledAt === null && b.settledAt === null) return a.id - b.id;
      if (a.settledAt === null) return -1;
      if (b.settledAt === null) return 1;
      return a.settledAt - b.settledAt || a.id - b.id;
    });
  const lotsById = new Map(lots.map(lot => [lot.id, lot]));

  for (const accrual of input.accruals) {
    const lot = lotsById.get(accrual.purchaseId);
    if (!lot) continue;
    const amount = toSats(accrual.amountBtc);
    lot.remainingYieldSats += accrual.direction === "credit" ? amount : -amount;
  }
  for (const lot of lots) {
    if (lot.remainingYieldSats < ZERO) lot.remainingYieldSats = ZERO;
  }

  const allocationsByRedemption = new Map<number, YieldPositionAllocation[]>();
  for (const allocation of input.priorAllocations) {
    const prior = allocationsByRedemption.get(allocation.redemptionId) ?? [];
    prior.push(allocation);
    allocationsByRedemption.set(allocation.redemptionId, prior);
  }

  const activeRedemptions = input.redemptions
    .filter(redemption => !["failed", "cancelled"].includes(redemption.status))
    .sort((a, b) => (timestamp(a.requestedAt) ?? 0) - (timestamp(b.requestedAt) ?? 0) || a.id - b.id);

  const consumePrincipalFifo = (amountSats: bigint) => {
    let remaining = amountSats;
    for (const lot of lots) {
      if (remaining <= ZERO) break;
      const consumed = lot.remainingPrincipalSats < remaining ? lot.remainingPrincipalSats : remaining;
      lot.remainingPrincipalSats -= consumed;
      remaining -= consumed;
    }
  };

  for (const redemption of activeRedemptions) {
    const allocations = allocationsByRedemption.get(redemption.id);
    if (!allocations?.length) {
      // Legacy redemptions predate per-lot allocations and only reserved principal.
      consumePrincipalFifo(toSats(redemption.btcAmount));
      continue;
    }
    for (const allocation of allocations) {
      const lot = lotsById.get(allocation.purchaseId);
      if (!lot) continue;
      lot.remainingPrincipalSats -= toSats(allocation.principalBtcAmount);
      lot.remainingYieldSats -=
        toSats(allocation.yieldBtcAmount) + toSats(allocation.forfeitedYieldBtcAmount);
      if (lot.remainingPrincipalSats < ZERO) lot.remainingPrincipalSats = ZERO;
      if (lot.remainingYieldSats < ZERO) lot.remainingYieldSats = ZERO;
    }
  }

  const perLot = lots.map(lot => {
    const maturityAt = lot.settledAt === null ? null : new Date(lot.settledAt + YIELD_LOCK_PERIOD_MS);
    const matured = maturityAt !== null && maturityAt.getTime() <= now;
    return { ...lot, maturityAt, matured };
  });
  const availableSats = perLot.reduce(
    (sum, lot) => sum + lot.remainingPrincipalSats + (lot.matured ? lot.remainingYieldSats : ZERO),
    ZERO
  );
  const redeemableWithoutForfeitureSats = perLot.reduce(
    (sum, lot) => sum + (lot.matured ? lot.remainingPrincipalSats + lot.remainingYieldSats : ZERO),
    ZERO
  );
  const earlyPrincipalSats = perLot.reduce(
    (sum, lot) => sum + (!lot.matured ? lot.remainingPrincipalSats : ZERO),
    ZERO
  );
  const nextMaturityMs = perLot
    .filter(lot => !lot.matured && lot.maturityAt !== null && lot.remainingPrincipalSats > ZERO)
    .map(lot => lot.maturityAt!.getTime())
    .sort((a, b) => a - b)[0] ?? null;

  const allocations: YieldExitAllocation[] = [];
  let earlyExitPrincipalSats = ZERO;
  let earlyExitBtcSats = ZERO;
  let yieldForfeitedSats = ZERO;
  if (input.requestedBtc !== undefined) {
    const requestedSats = toSats(input.requestedBtc);
    if (requestedSats <= ZERO) throw new Error("A quantidade de resgate precisa ser positiva.");
    if (requestedSats > availableSats)
      throw new Error("Saldo disponível insuficiente para este resgate.");

    let remainingRequest = requestedSats;
    for (const lot of perLot) {
      if (remainingRequest <= ZERO) break;
      const principal = lot.remainingPrincipalSats < remainingRequest ? lot.remainingPrincipalSats : remainingRequest;
      if (principal > ZERO) {
        lot.remainingPrincipalSats -= principal;
        remainingRequest -= principal;
        let forfeited = ZERO;
        if (!lot.matured) {
          earlyExitPrincipalSats += principal;
          earlyExitBtcSats += principal;
          forfeited = lot.remainingYieldSats;
          lot.remainingYieldSats = ZERO;
          yieldForfeitedSats += forfeited;
        }
        allocations.push({
          purchaseId: lot.id,
          principalBtcAmount: fromSats(principal),
          yieldBtcAmount: "0.00000000",
          forfeitedYieldBtcAmount: fromSats(forfeited),
          earlyExit: !lot.matured,
          maturityAt: lot.maturityAt,
        });
      }
      if (remainingRequest > ZERO && lot.matured && lot.remainingYieldSats > ZERO) {
        const paidYield = lot.remainingYieldSats < remainingRequest ? lot.remainingYieldSats : remainingRequest;
        lot.remainingYieldSats -= paidYield;
        remainingRequest -= paidYield;
        const existing = allocations.find(allocation => allocation.purchaseId === lot.id);
        if (existing) {
          existing.yieldBtcAmount = fromSats(toSats(existing.yieldBtcAmount) + paidYield);
        } else {
          allocations.push({
            purchaseId: lot.id,
            principalBtcAmount: "0.00000000",
            yieldBtcAmount: fromSats(paidYield),
            forfeitedYieldBtcAmount: "0.00000000",
            earlyExit: false,
            maturityAt: lot.maturityAt,
          });
        }
      }
    }
    if (remainingRequest > ZERO) throw new Error("Saldo disponível insuficiente para este resgate.");
  }

  return {
    availableBtc: fromSats(availableSats),
    redeemableWithoutForfeitureBtc: fromSats(redeemableWithoutForfeitureSats),
    earlyExitPrincipalBtc: fromSats(earlyPrincipalSats),
    earlyExit: earlyExitBtcSats > ZERO,
    earlyExitBtcAmount: fromSats(earlyExitBtcSats),
    yieldForfeitedBtc: fromSats(yieldForfeitedSats),
    nextMaturityAt: nextMaturityMs === null ? null : new Date(nextMaturityMs),
    allocations,
  };
}
