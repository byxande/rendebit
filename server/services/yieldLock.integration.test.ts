import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { createPool } from "mysql2/promise";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  customerProfiles,
  ledgerEntries,
  purchaseQuotes,
  purchases,
  redemptionPositionAllocations,
  redemptionQuotes,
  redemptions,
  users,
} from "../../drizzle/schema";
import {
  advanceSandboxRedemption,
  createRedemptionQuote,
  failSandboxRedemption,
  getYieldLockSummary,
  settleSandboxRedemption,
  startSandboxRedemption,
} from "../db";

// Não roda na suíte comum. Requer opt-in explícito e schema já migrado até 0016.
// Cria dados sandbox sem providers/HTTP e remove somente linhas dos próprios usuários.
const enabled = process.env.RUN_YIELD_LOCK_DB_TESTS === "1";
const DAY_MS = 24 * 60 * 60 * 1_000;
const fixtureUserIds: number[] = [];
let pool: ReturnType<typeof createPool> | undefined;
let db: ReturnType<typeof drizzle> | undefined;

function fixtureDb() {
  if (!db) throw new Error("Conexão de fixtures indisponível.");
  return db;
}

function key(prefix: string) {
  return `${prefix}-${randomUUID()}`;
}

async function seedUserWithPosition(input: {
  principalBtc: string;
  yieldBtc?: string;
  settledDaysAgo: number;
}) {
  const database = fixtureDb();
  const openId = randomUUID();
  await database.insert(users).values({
    openId,
    name: "Yield lock DB integration fixture",
    email: `${openId}@yield-lock.integration.test`,
    loginMethod: "integration-test",
  });
  const user = (
    await database
      .select({ id: users.id })
      .from(users)
      .where(eq(users.openId, openId))
      .limit(1)
  )[0];
  if (!user) throw new Error("Não foi possível recuperar o usuário de fixture.");
  fixtureUserIds.push(user.id);

  await database.insert(customerProfiles).values({
    userId: user.id,
    legalName: "Fixture Yield Lock",
    cpfMasked: "***.***.***-00",
    country: "BR",
    pixBank: "Banco sandbox",
    pixAccountMasked: "fixture-****-0001",
    pixOwnershipConfirmed: true,
    verificationStatus: "verified",
    verifiedAt: new Date(),
  });

  const amountBrl = (Number(input.principalBtc) * 500_000).toFixed(2);
  const purchaseQuoteKey = key("yield-lock-purchase-quote");
  await database.insert(purchaseQuotes).values({
    userId: user.id,
    amountBrl,
    referenceBtcBrl: "500000.00",
    executionBtcBrl: "500000.00",
    spreadBps: 0,
    serviceFeeBrl: (Number(amountBrl) * 0.01).toFixed(2),
    btcAmount: input.principalBtc,
    status: "confirmed",
    idempotencyKey: purchaseQuoteKey,
    expiresAt: new Date(Date.now() + DAY_MS),
  });
  const quote = (
    await database
      .select({ id: purchaseQuotes.id })
      .from(purchaseQuotes)
      .where(eq(purchaseQuotes.idempotencyKey, purchaseQuoteKey))
      .limit(1)
  )[0];
  if (!quote) throw new Error("Não foi possível recuperar a cotação de fixture.");

  const purchaseReference = key("yield-lock-purchase");
  const settledAt = new Date(Date.now() - input.settledDaysAgo * DAY_MS);
  await database.insert(purchases).values({
    userId: user.id,
    quoteId: quote.id,
    externalReference: purchaseReference,
    paymentMethod: "pix",
    paymentProvider: "sandbox",
    paymentStatus: "approved",
    amountBrl,
    serviceFeeBrl: (Number(amountBrl) * 0.01).toFixed(2),
    btcAmount: input.principalBtc,
    executionBtcBrl: "500000.00",
    status: "settled",
    yieldStatus: "active",
    settledAt,
  });
  const purchase = (
    await database
      .select({ id: purchases.id })
      .from(purchases)
      .where(eq(purchases.externalReference, purchaseReference))
      .limit(1)
  )[0];
  if (!purchase) throw new Error("Não foi possível recuperar a compra de fixture.");

  if (input.yieldBtc && input.yieldBtc !== "0.00000000") {
    await database.insert(ledgerEntries).values({
      userId: user.id,
      purchaseId: purchase.id,
      entryType: "yield_accrual",
      direction: "credit",
      account: "customer_yield_accrued",
      currency: "BTC",
      amount: input.yieldBtc,
      idempotencyKey: key("yield-lock-accrual"),
      metadata: JSON.stringify({ mode: "sandbox", fixture: true }),
    });
  }

  return { userId: user.id, purchaseId: purchase.id };
}

async function quoteFor(userId: number, btcAmount: number) {
  const grossBrl = btcAmount * 500_000;
  const protocolFeeBrl = grossBrl * 0.0015;
  const conversionPixFeeBrl = grossBrl * 0.0045;
  return createRedemptionQuote({
    userId,
    quote: {
      btcAmount,
      referenceBtcBrl: 500_000,
      grossBrl,
      protocolFeeBps: 15,
      protocolFeeBrl,
      conversionPixFeeBps: 45,
      conversionPixFeeBrl,
      netBrl: grossBrl - protocolFeeBrl - conversionPixFeeBrl,
    },
    idempotencyKey: key("yield-lock-redemption-quote"),
    expiresAt: new Date(Date.now() + DAY_MS),
  });
}

async function startRedemption(input: {
  userId: number;
  quoteId: number;
  earlyExitAccepted: boolean;
  exitPreview: {
    earlyExitBtcAmount: string;
    yieldForfeitedBtc: string;
  };
}) {
  return startSandboxRedemption({
    ...input,
    idempotencyKey: key("yield-lock-redemption"),
  });
}

async function moveToPixAndSettle(input: {
  userId: number;
  redemptionId: number;
  idempotencyKey?: string;
}) {
  await advanceSandboxRedemption({
    userId: input.userId,
    redemptionId: input.redemptionId,
    stage: "pix",
    externalReference: key("yield-lock-pix"),
  });
  return settleSandboxRedemption({
    userId: input.userId,
    redemptionId: input.redemptionId,
    idempotencyKey: input.idempotencyKey ?? key("yield-lock-settlement"),
  });
}

describe.skipIf(!enabled)("Yield lock — integração SQL sandbox", () => {
  beforeAll(async () => {
    if (process.env.NODE_ENV === "production" || !process.env.DATABASE_URL) {
      throw new Error(
        "Os testes SQL exigem DATABASE_URL de sandbox e NODE_ENV diferente de production."
      );
    }
    pool = createPool({ uri: process.env.DATABASE_URL, connectionLimit: 4 });
    db = drizzle(pool);
    // Falha cedo e sem escrita se a migration 0016 ainda não estiver aplicada.
    await fixtureDb()
      .select({ id: redemptionPositionAllocations.id })
      .from(redemptionPositionAllocations)
      .limit(1);
  });

  afterEach(async () => {
    if (!db || fixtureUserIds.length === 0) return;
    const database = fixtureDb();
    const userIds = [...fixtureUserIds];
    const ownedRedemptions = await database
      .select({ id: redemptions.id })
      .from(redemptions)
      .where(inArray(redemptions.userId, userIds));
    const redemptionIds = ownedRedemptions.map(row => row.id);

    // Exclusão estrita por usuário/IDs próprios, na ordem das FKs.
    if (redemptionIds.length > 0) {
      await database
        .delete(redemptionPositionAllocations)
        .where(inArray(redemptionPositionAllocations.redemptionId, redemptionIds));
    }
    await database
      .delete(ledgerEntries)
      .where(inArray(ledgerEntries.userId, userIds));
    await database.delete(redemptions).where(inArray(redemptions.userId, userIds));
    await database
      .delete(redemptionQuotes)
      .where(inArray(redemptionQuotes.userId, userIds));
    await database.delete(purchases).where(inArray(purchases.userId, userIds));
    await database
      .delete(purchaseQuotes)
      .where(inArray(purchaseQuotes.userId, userIds));
    await database
      .delete(customerProfiles)
      .where(inArray(customerProfiles.userId, userIds));
    await database.delete(users).where(inArray(users.id, userIds));
    fixtureUserIds.length = 0;
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  it("rejeita saída antecipada sem aceite e mantém a cotação ativa", async () => {
    const { userId } = await seedUserWithPosition({
      principalBtc: "0.05000000",
      yieldBtc: "0.00200000",
      settledDaysAgo: 10,
    });
    const quote = await quoteFor(userId, 0.01);

    await expect(
      startRedemption({
        userId,
        quoteId: quote.id,
        earlyExitAccepted: false,
        exitPreview: { earlyExitBtcAmount: "0.01000000", yieldForfeitedBtc: "0.00200000" },
      })
    ).rejects.toThrow("Confirme que aceita perder todo o rendimento acumulado");

    const savedQuote = (
      await fixtureDb()
        .select({ status: redemptionQuotes.status })
        .from(redemptionQuotes)
        .where(eq(redemptionQuotes.id, quote.id))
        .limit(1)
    )[0];
    expect(savedQuote?.status).toBe("active");
  });

  it("exige nova cotação se o rendimento a perder mudou após o aceite", async () => {
    const { userId, purchaseId } = await seedUserWithPosition({
      principalBtc: "0.05000000",
      yieldBtc: "0.00200000",
      settledDaysAgo: 10,
    });
    const quote = await quoteFor(userId, 0.01);
    await fixtureDb().insert(ledgerEntries).values({
      userId,
      purchaseId,
      entryType: "yield_accrual",
      direction: "credit",
      account: "customer_yield_accrued",
      currency: "BTC",
      amount: "0.00100000",
      idempotencyKey: key("yield-lock-preview-changed"),
      metadata: JSON.stringify({ mode: "sandbox", fixture: true }),
    });

    await expect(startRedemption({
      userId,
      quoteId: quote.id,
      earlyExitAccepted: true,
      exitPreview: { earlyExitBtcAmount: "0.01000000", yieldForfeitedBtc: "0.00200000" },
    })).rejects.toThrow("mudou desde a cotação");
    expect((await getYieldLockSummary(userId)).availableBtc).toBe(0.05);
    const updatedQuote = await quoteFor(userId, 0.01);
    expect(updatedQuote.yieldForfeitedBtc).toBe("0.00300000");
  });

  it("resgate parcial antecipado perde todo o yield do lote e salva só o principal retirado", async () => {
    const { userId } = await seedUserWithPosition({
      principalBtc: "0.05000000",
      yieldBtc: "0.00200000",
      settledDaysAgo: 10,
    });
    const quote = await quoteFor(userId, 0.01);
    const redemption = await startRedemption({
      userId,
      quoteId: quote.id,
      earlyExitAccepted: true,
      exitPreview: { earlyExitBtcAmount: "0.01000000", yieldForfeitedBtc: "0.00200000" },
    });

    expect(redemption.earlyExitAccepted).toBe(true);
    expect(redemption.earlyExitPrincipalBtc).toBe("0.01000000");
    expect(redemption.earlyExitPrincipalBtc).not.toBe("0.05000000");
    expect(redemption.yieldForfeitedBtc).toBe("0.00200000");

    const allocation = (
      await fixtureDb()
        .select()
        .from(redemptionPositionAllocations)
        .where(eq(redemptionPositionAllocations.redemptionId, redemption.id))
        .limit(1)
    )[0];
    expect(allocation?.principalBtcAmount).toBe("0.01000000");
    expect(allocation?.yieldBtcAmount).toBe("0.00000000");
    expect(allocation?.forfeitedYieldBtcAmount).toBe("0.00200000");
    expect((await getYieldLockSummary(userId)).availableBtc).toBe(0.04);

    await moveToPixAndSettle({ userId, redemptionId: redemption.id });
    const exits = await fixtureDb()
      .select({ amount: ledgerEntries.amount, account: ledgerEntries.account })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.redemptionId, redemption.id),
          eq(ledgerEntries.entryType, "yield_exit"),
          eq(ledgerEntries.currency, "BTC")
        )
      );
    expect(exits).toHaveLength(2);
    expect(exits.map(entry => entry.amount).sort()).toEqual([
      "0.00200000",
      "0.01000000",
    ]);
    expect((await getYieldLockSummary(userId)).availableBtc).toBe(0.04);
  });

  it("libera principal e yield após 90 dias, sem penalidade; liquidação é idempotente", async () => {
    const { userId } = await seedUserWithPosition({
      principalBtc: "0.05000000",
      yieldBtc: "0.00200000",
      settledDaysAgo: 91,
    });
    const initial = await getYieldLockSummary(userId);
    expect(initial.availableBtc).toBe(0.052);
    expect(initial.redeemableWithoutForfeitureBtc).toBe(0.052);
    const quote = await quoteFor(userId, 0.052);
    const redemption = await startRedemption({
      userId,
      quoteId: quote.id,
      earlyExitAccepted: false,
      exitPreview: { earlyExitBtcAmount: "0.00000000", yieldForfeitedBtc: "0.00000000" },
    });

    expect(redemption.earlyExitAccepted).toBe(false);
    expect(redemption.earlyExitPrincipalBtc).toBe("0.00000000");
    expect(redemption.yieldForfeitedBtc).toBe("0.00000000");
    const allocation = (
      await fixtureDb()
        .select()
        .from(redemptionPositionAllocations)
        .where(eq(redemptionPositionAllocations.redemptionId, redemption.id))
        .limit(1)
    )[0];
    expect(allocation?.principalBtcAmount).toBe("0.05000000");
    expect(allocation?.yieldBtcAmount).toBe("0.00200000");
    expect(allocation?.forfeitedYieldBtcAmount).toBe("0.00000000");

    const settlementKey = key("yield-lock-mature-settlement");
    await moveToPixAndSettle({
      userId,
      redemptionId: redemption.id,
      idempotencyKey: settlementKey,
    });
    const firstLedger = await fixtureDb()
      .select({ id: ledgerEntries.id })
      .from(ledgerEntries)
      .where(eq(ledgerEntries.redemptionId, redemption.id));
    const repeated = await settleSandboxRedemption({
      userId,
      redemptionId: redemption.id,
      idempotencyKey: settlementKey,
    });
    const secondLedger = await fixtureDb()
      .select({ id: ledgerEntries.id })
      .from(ledgerEntries)
      .where(eq(ledgerEntries.redemptionId, redemption.id));

    expect(repeated.status).toBe("settled");
    expect(secondLedger).toHaveLength(firstLedger.length);
    expect((await getYieldLockSummary(userId)).availableBtc).toBe(0);
  });

  it("falha libera a reserva e yield; manual_review continua reservando principal", async () => {
    const { userId } = await seedUserWithPosition({
      principalBtc: "0.05000000",
      yieldBtc: "0.00200000",
      settledDaysAgo: 10,
    });
    const failedQuote = await quoteFor(userId, 0.01);
    const failed = await startRedemption({
      userId,
      quoteId: failedQuote.id,
      earlyExitAccepted: true,
      exitPreview: { earlyExitBtcAmount: "0.01000000", yieldForfeitedBtc: "0.00200000" },
    });
    await failSandboxRedemption(userId, failed.id, "Falha sandbox de fixture", false);
    const failedRow = (
      await fixtureDb()
        .select({ status: redemptions.status })
        .from(redemptions)
        .where(eq(redemptions.id, failed.id))
        .limit(1)
    )[0];
    expect(failedRow?.status).toBe("failed");
    expect((await getYieldLockSummary(userId)).availableBtc).toBe(0.05);
    const afterFailureQuote = await quoteFor(userId, 0.01);
    expect(afterFailureQuote.yieldForfeitedBtc).toBe("0.00200000");

    const reviewQuote = await quoteFor(userId, 0.01);
    const review = await startRedemption({
      userId,
      quoteId: reviewQuote.id,
      earlyExitAccepted: true,
      exitPreview: { earlyExitBtcAmount: "0.01000000", yieldForfeitedBtc: "0.00200000" },
    });
    await failSandboxRedemption(userId, review.id, "Revisão manual de fixture", true);
    const reviewRow = (
      await fixtureDb()
        .select({ status: redemptions.status })
        .from(redemptions)
        .where(eq(redemptions.id, review.id))
        .limit(1)
    )[0];
    expect(reviewRow?.status).toBe("manual_review");
    expect((await getYieldLockSummary(userId)).availableBtc).toBe(0.04);
    const remainingQuote = await quoteFor(userId, 0.04);
    expect(remainingQuote.earlyExitBtcAmount).toBe("0.04000000");
    expect(remainingQuote.yieldForfeitedBtc).toBe("0.00000000");
  });

  it("serializa reservas concorrentes acima do saldo: somente uma é aceita", async () => {
    const { userId } = await seedUserWithPosition({
      principalBtc: "0.05000000",
      yieldBtc: "0.00200000",
      settledDaysAgo: 10,
    });
    const [firstQuote, secondQuote] = await Promise.all([
      quoteFor(userId, 0.04),
      quoteFor(userId, 0.04),
    ]);
    const outcomes = await Promise.allSettled([
      startRedemption({
        userId,
        quoteId: firstQuote.id,
        earlyExitAccepted: true,
        exitPreview: { earlyExitBtcAmount: "0.04000000", yieldForfeitedBtc: "0.00200000" },
      }),
      startRedemption({
        userId,
        quoteId: secondQuote.id,
        earlyExitAccepted: true,
        exitPreview: { earlyExitBtcAmount: "0.04000000", yieldForfeitedBtc: "0.00200000" },
      }),
    ]);
    const accepted = outcomes.filter(outcome => outcome.status === "fulfilled");
    const rejected = outcomes.filter(outcome => outcome.status === "rejected");

    expect(accepted).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    if (rejected[0]?.status === "rejected") {
      expect(String(rejected[0].reason)).toContain("Saldo disponível insuficiente");
    }
    expect((await getYieldLockSummary(userId)).availableBtc).toBe(0.01);
  });

  it("liquida resgate legado sem allocations pelo principal, sem penalidade retroativa", async () => {
    const { userId } = await seedUserWithPosition({
      principalBtc: "0.05000000",
      yieldBtc: "0.00200000",
      settledDaysAgo: 10,
    });
    const quote = await quoteFor(userId, 0.01);
    const database = fixtureDb();
    const externalReference = key("yield-lock-legacy-redemption");
    await database
      .update(redemptionQuotes)
      .set({ status: "confirmed" })
      .where(eq(redemptionQuotes.id, quote.id));
    await database.insert(redemptions).values({
      userId,
      quoteId: quote.id,
      externalReference,
      btcAmount: "0.01000000",
      grossBrl: "5000.00",
      protocolFeeBrl: "7.50",
      conversionPixFeeBrl: "22.50",
      netBrl: "4970.00",
      pixDestinationMasked: "fixture-****-0001",
      earlyExitAccepted: false,
      earlyExitPrincipalBtc: "0.00000000",
      yieldForfeitedBtc: "0.00000000",
      status: "processing",
      stage: "pix",
    });
    const legacy = (
      await database
        .select({ id: redemptions.id })
        .from(redemptions)
        .where(eq(redemptions.externalReference, externalReference))
        .limit(1)
    )[0];
    if (!legacy) throw new Error("Não foi possível recuperar a redemption legada.");

    const settled = await settleSandboxRedemption({
      userId,
      redemptionId: legacy.id,
      idempotencyKey: key("yield-lock-legacy-settlement"),
    });
    expect(settled.status).toBe("settled");
    const yieldExits = await database
      .select({ amount: ledgerEntries.amount, metadata: ledgerEntries.metadata })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.redemptionId, legacy.id),
          eq(ledgerEntries.entryType, "yield_exit"),
          eq(ledgerEntries.currency, "BTC")
        )
      );
    expect(yieldExits).toHaveLength(1);
    expect(yieldExits[0]?.amount).toBe("0.01000000");
    expect(JSON.parse(yieldExits[0]?.metadata ?? "{}")).toMatchObject({
      legacy: true,
    });
  });
});
