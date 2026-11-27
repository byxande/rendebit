import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import {
  authEvents,
  appNotifications,
  btcLiquiditySettlements,
  customerWallets,
  customerProfiles,
  dailyReconciliations,
  InsertUser,
  ledgerEntries,
  pixDeposits,
  profitCapitalSweeps,
  profitDistributions,
  profitSweepApprovals,
  providerEvents,
  purchaseQuotes,
  purchases,
  redemptionQuotes,
  redemptionPositionAllocations,
  redemptions,
  treasurySettings,
  users,
  xverseActions,
} from "../drizzle/schema";
import { ENV } from "./_core/env";
import {
  calculateDistributableProfit,
  calculateProfitStbtcSweep,
  estimateDistributionAsset,
  isValidStacksAddress,
} from "./finance";
import { sandboxProfitConversionQuoteProvider } from "./providers/sandbox";
import {
  calculateYieldExitAssessment,
  type YieldAccrual,
  type YieldPositionAllocation,
} from "../shared/yieldLock";

let _db: ReturnType<typeof drizzle> | null = null;

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível.");
  return db;
}

function sumBtcAmounts(values: string[]) {
  const scale = BigInt(100_000_000);
  const sats = values.reduce((sum, value) => {
    const match = value.match(/^(\d+)(?:\.(\d{1,8}))?$/);
    if (!match) throw new Error(`Quantidade BTC inválida: ${value}`);
    return (
      sum +
      BigInt(match[1]) * scale +
      BigInt((match[2] ?? "").padEnd(8, "0"))
    );
  }, BigInt(0));
  const whole = sats / scale;
  const fraction = (sats % scale).toString().padStart(8, "0");
  return `${whole}.${fraction}`;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) return;

  const values: InsertUser = { openId: user.openId };
  const updateSet: Record<string, unknown> = {};
  for (const field of ["name", "email", "loginMethod"] as const) {
    if (user[field] !== undefined) {
      values[field] = user[field] ?? null;
      updateSet[field] = user[field] ?? null;
    }
  }
  if (user.lastSignedIn !== undefined) {
    values.lastSignedIn = user.lastSignedIn;
    updateSet.lastSignedIn = user.lastSignedIn;
  }
  if (user.role !== undefined) {
    values.role = user.role;
    updateSet.role = user.role;
  } else if (user.openId === ENV.ownerOpenId) {
    values.role = "admin";
    updateSet.role = "admin";
  }
  if (!values.lastSignedIn) values.lastSignedIn = new Date();
  if (Object.keys(updateSet).length === 0) updateSet.lastSignedIn = new Date();

  await db
    .insert(users)
    .values(values)
    .onDuplicateKeyUpdate({ set: updateSet });
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;
  return (
    await db.select().from(users).where(eq(users.openId, openId)).limit(1)
  )[0];
}

export async function getTreasuryOwnerUserId(fallbackUserId: number) {
  const db = await requireDb();
  if (ENV.ownerOpenId) {
    const owner = await getUserByOpenId(ENV.ownerOpenId);
    if (owner?.id) return owner.id;
  }
  const existing = (
    await db
      .select({ ownerUserId: treasurySettings.ownerUserId })
      .from(treasurySettings)
      .limit(1)
  )[0];
  return existing?.ownerUserId ?? fallbackUserId;
}

export async function recordAuthEvent(input: {
  userId: number;
  provider: "google" | "apple" | "github";
  eventType: "sign_in" | "sign_out";
}) {
  const db = await getDb();
  if (!db) return;
  await db.insert(authEvents).values(input);
}

export async function getCustomerProfile(userId: number) {
  const db = await requireDb();
  return (
    (
      await db
        .select()
        .from(customerProfiles)
        .where(eq(customerProfiles.userId, userId))
        .limit(1)
    )[0] ?? null
  );
}

export async function listCustomerWallets(userId: number) {
  const db = await requireDb();
  return db
    .select()
    .from(customerWallets)
    .where(eq(customerWallets.userId, userId))
    .orderBy(desc(customerWallets.createdAt));
}

export async function saveCustomerStacksWallet(input: {
  userId: number;
  address: string;
  network: "testnet" | "mainnet";
  label?: string | null;
}) {
  const db = await requireDb();
  const address = input.address.trim();
  if (!isValidStacksAddress(address, input.network)) {
    throw new Error(
      `Endereço Stacks inválido para a ${input.network === "testnet" ? "testnet" : "mainnet"}.`
    );
  }
  return db.transaction(async tx => {
    await tx
      .update(customerWallets)
      .set({ isPrimary: false })
      .where(
        and(
          eq(customerWallets.userId, input.userId),
          eq(customerWallets.network, input.network),
          eq(customerWallets.status, "active")
        )
      );
    await tx
      .insert(customerWallets)
      .values({
        userId: input.userId,
        address,
        network: input.network,
        label: input.label?.trim().slice(0, 100) || "Carteira principal",
        isPrimary: true,
        status: "active",
        verifiedAt: new Date(),
      })
      .onDuplicateKeyUpdate({
        set: {
          label: input.label?.trim().slice(0, 100) || "Carteira principal",
          isPrimary: true,
          status: "active",
          verifiedAt: new Date(),
        },
      });
    const wallet = (
      await tx
        .select()
        .from(customerWallets)
        .where(
          and(
            eq(customerWallets.userId, input.userId),
            eq(customerWallets.address, address),
            eq(customerWallets.network, input.network)
          )
        )
        .limit(1)
    )[0];
    if (!wallet) throw new Error("Não foi possível salvar a carteira Stacks.");
    if (input.network === "testnet") {
      await tx
        .update(btcLiquiditySettlements)
        .set({
          customerWalletId: wallet.id,
          status: "stacks_pending",
          blockerReason: null,
        })
        .where(
          and(
            eq(btcLiquiditySettlements.userId, input.userId),
            eq(btcLiquiditySettlements.network, "testnet"),
            eq(btcLiquiditySettlements.status, "blocked")
          )
        );
    }
    return wallet;
  });
}

export async function getPrimaryCustomerStacksWallet(
  userId: number,
  network: "testnet" | "mainnet" = "testnet"
) {
  const db = await requireDb();
  return (
    (
      await db
        .select()
        .from(customerWallets)
        .where(
          and(
            eq(customerWallets.userId, userId),
            eq(customerWallets.network, network),
            eq(customerWallets.status, "active"),
            eq(customerWallets.isPrimary, true)
          )
        )
        .limit(1)
    )[0] ?? null
  );
}

export async function getCustomerWalletById(userId: number, walletId: number) {
  const db = await requireDb();
  return (
    (
      await db
        .select()
        .from(customerWallets)
        .where(
          and(
            eq(customerWallets.id, walletId),
            eq(customerWallets.userId, userId),
            eq(customerWallets.status, "active")
          )
        )
        .limit(1)
    )[0] ?? null
  );
}

export async function recordXverseAction(input: {
  userId: number;
  actionType: "wallet_connection" | "withdrawal" | "swap" | "yield";
  network: "testnet" | "mainnet";
  walletAddress: string;
  status:
    | "connected"
    | "intent_created"
    | "signed"
    | "submitted"
    | "confirmed"
    | "rejected"
    | "blocked";
  customerWalletId?: number | null;
  unsignedTransaction?: string | null;
  signedTransaction?: string | null;
  transactionId?: string | null;
  providerReference?: string | null;
  failureReason?: string | null;
  metadata?: unknown;
  idempotencyKey: string;
}) {
  const db = await requireDb();
  const existing = (
    await db
      .select()
      .from(xverseActions)
      .where(eq(xverseActions.idempotencyKey, input.idempotencyKey))
      .limit(1)
  )[0];
  if (existing) {
    if (existing.userId !== input.userId)
      throw new Error("Chave idempotente já pertence a outro usuário.");
    return existing;
  }
  await db.insert(xverseActions).values({
    userId: input.userId,
    customerWalletId: input.customerWalletId ?? null,
    actionType: input.actionType,
    network: input.network,
    walletAddress: input.walletAddress,
    status: input.status,
    unsignedTransaction: input.unsignedTransaction ?? null,
    signedTransaction: input.signedTransaction ?? null,
    transactionId: input.transactionId ?? null,
    providerReference: input.providerReference ?? null,
    failureReason: input.failureReason?.slice(0, 2_000) ?? null,
    metadata: input.metadata ? JSON.stringify(input.metadata) : null,
    idempotencyKey: input.idempotencyKey,
  });
  const action = (
    await db
      .select()
      .from(xverseActions)
      .where(eq(xverseActions.idempotencyKey, input.idempotencyKey))
      .limit(1)
  )[0];
  if (action?.status === "intent_created") {
    await ensureXverseConfirmationNotification(action);
  }
  return action;
}

function xverseActionCopy(actionType: "withdrawal" | "swap" | "yield") {
  if (actionType === "withdrawal") {
    return {
      title: "Confira um recebimento",
      body: "Há um pedido de recebimento esperando sua confirmação. Confira os detalhes antes de continuar.",
    };
  }
  if (actionType === "swap") {
    return {
      title: "Confira uma troca",
      body: "Há um pedido de troca esperando sua confirmação. Confira os detalhes antes de continuar.",
    };
  }
  return {
    title: "Confira uma atualização",
    body: "Há uma atualização da sua conta esperando sua confirmação. Confira os detalhes antes de continuar.",
  };
}

async function ensureXverseConfirmationNotification(action: {
  id: number;
  userId: number;
  actionType: "wallet_connection" | "withdrawal" | "swap" | "yield";
}) {
  if (action.actionType === "wallet_connection") return;
  const copy = xverseActionCopy(action.actionType);
  const db = await requireDb();
  await db
    .insert(appNotifications)
    .values({
      userId: action.userId,
      kind: "confirmation_required",
      title: copy.title,
      body: copy.body,
      actionLabel: "Conferir agora",
      actionView: "reservas",
      relatedXverseActionId: action.id,
      dedupeKey: `xverse-confirmation-${action.id}`,
    })
    .onDuplicateKeyUpdate({
      set: { dedupeKey: `xverse-confirmation-${action.id}` },
    });
}

export async function listXverseActions(userId: number) {
  const db = await requireDb();
  return db
    .select()
    .from(xverseActions)
    .where(eq(xverseActions.userId, userId))
    .orderBy(desc(xverseActions.createdAt));
}

export async function listAppNotifications(userId: number) {
  const db = await requireDb();
  const pendingActions = await db
    .select({
      id: xverseActions.id,
      userId: xverseActions.userId,
      actionType: xverseActions.actionType,
    })
    .from(xverseActions)
    .where(
      and(
        eq(xverseActions.userId, userId),
        eq(xverseActions.status, "intent_created")
      )
    );
  for (const action of pendingActions) {
    await ensureXverseConfirmationNotification(action);
  }
  const notifications = await db
    .select()
    .from(appNotifications)
    .where(eq(appNotifications.userId, userId))
    .orderBy(desc(appNotifications.createdAt))
    .limit(30);
  return {
    notifications,
    unreadCount: notifications.filter(notification => !notification.readAt).length,
  };
}

export async function markAppNotificationRead(input: {
  userId: number;
  notificationId: number;
}) {
  const db = await requireDb();
  await db
    .update(appNotifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(appNotifications.id, input.notificationId),
        eq(appNotifications.userId, input.userId)
      )
    );
  return { success: true as const };
}

export async function markAllAppNotificationsRead(userId: number) {
  const db = await requireDb();
  await db
    .update(appNotifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(appNotifications.userId, userId),
        sql`${appNotifications.readAt} IS NULL`
      )
    );
  return { success: true as const };
}

export async function markXverseActionSigned(input: {
  userId: number;
  actionId: number;
  signedTransaction: string;
}) {
  const db = await requireDb();
  const action = (
    await db
      .select()
      .from(xverseActions)
      .where(
        and(
          eq(xverseActions.id, input.actionId),
          eq(xverseActions.userId, input.userId)
        )
      )
      .limit(1)
  )[0];

  if (!action) throw new Error("Pedido de confirmação não encontrado.");
  if (action.status === "signed") return action;
  if (action.status !== "intent_created") {
    throw new Error("Este pedido não está mais disponível para confirmação.");
  }

  await db
    .update(xverseActions)
    .set({ status: "signed", signedTransaction: input.signedTransaction })
    .where(
      and(
        eq(xverseActions.id, input.actionId),
        eq(xverseActions.userId, input.userId),
        eq(xverseActions.status, "intent_created")
      )
    );

  await db
    .update(appNotifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(appNotifications.userId, input.userId),
        eq(appNotifications.relatedXverseActionId, input.actionId)
      )
    );

  return (
    await db
      .select()
      .from(xverseActions)
      .where(
        and(
          eq(xverseActions.id, input.actionId),
          eq(xverseActions.userId, input.userId)
        )
      )
      .limit(1)
  )[0];
}

export async function listOperationalXverseActions() {
  const db = await requireDb();
  return db.select().from(xverseActions).orderBy(desc(xverseActions.createdAt));
}

export async function upsertSandboxProfile(input: {
  userId: number;
  legalName: string;
  cpfMasked: string;
  pixBank: string;
  pixAccountMasked: string;
  pixOwnershipConfirmed: boolean;
}) {
  const db = await requireDb();
  await db
    .insert(customerProfiles)
    .values({
      ...input,
      country: "BR",
      verificationStatus: "pending",
    })
    .onDuplicateKeyUpdate({
      set: {
        legalName: input.legalName,
        cpfMasked: input.cpfMasked,
        pixBank: input.pixBank,
        pixAccountMasked: input.pixAccountMasked,
        pixOwnershipConfirmed: input.pixOwnershipConfirmed,
      },
    });
  return getCustomerProfile(input.userId);
}

export async function verifySandboxProfile(
  userId: number,
  providerReference: string
) {
  const db = await requireDb();
  await db
    .update(customerProfiles)
    .set({
      verificationStatus: "verified",
      providerReference,
      verifiedAt: new Date(),
    })
    .where(eq(customerProfiles.userId, userId));
  return getCustomerProfile(userId);
}

export async function recordProviderEvent(input: {
  provider:
    | "sandbox_kyc"
    | "sandbox_pix"
    | "sandbox_payments"
    | "sandbox_binance"
    | "binance"
    | "mercado_pago"
    | "sandbox_custody"
    | "sandbox_stacks"
    | "stacks_testnet";
  eventType: string;
  externalId: string;
  payload: unknown;
  idempotencyKey: string;
}) {
  const db = await requireDb();
  const existing = (
    await db
      .select()
      .from(providerEvents)
      .where(eq(providerEvents.idempotencyKey, input.idempotencyKey))
      .limit(1)
  )[0];
  if (existing) return existing;
  await db
    .insert(providerEvents)
    .values({
      ...input,
      signatureVerified: true,
      status: "processed",
      payload: JSON.stringify(input.payload),
      processedAt: new Date(),
    })
    .onDuplicateKeyUpdate({
      set: { idempotencyKey: input.idempotencyKey },
    });
  return (
    await db
      .select()
      .from(providerEvents)
      .where(eq(providerEvents.idempotencyKey, input.idempotencyKey))
      .limit(1)
  )[0];
}

export async function getProviderEventByIdempotencyKey(idempotencyKey: string) {
  const db = await requireDb();
  return (
    await db
      .select()
      .from(providerEvents)
      .where(eq(providerEvents.idempotencyKey, idempotencyKey))
      .limit(1)
  )[0];
}

export async function startPixDeposit(input: {
  userId: number;
  amountBrl: number;
  idempotencyKey: string;
  expiresAt: Date;
}) {
  const db = await requireDb();
  const existing = (
    await db
      .select()
      .from(pixDeposits)
      .where(eq(pixDeposits.idempotencyKey, input.idempotencyKey))
      .limit(1)
  )[0];
  if (existing) {
    if (existing.userId !== input.userId)
      throw new Error("Chave idempotente já pertence a outro usuário.");
    return existing;
  }
  const profile = await getCustomerProfile(input.userId);
  if (!profile || profile.verificationStatus !== "verified")
    throw new Error(
      "Conclua a verificação sandbox antes de depositar via Pix."
    );
  await db.insert(pixDeposits).values({
    userId: input.userId,
    amountBrl: input.amountBrl.toFixed(2),
    idempotencyKey: input.idempotencyKey,
    expiresAt: input.expiresAt,
  });
  return (
    await db
      .select()
      .from(pixDeposits)
      .where(eq(pixDeposits.idempotencyKey, input.idempotencyKey))
      .limit(1)
  )[0];
}

export async function attachPixDepositCharge(input: {
  userId: number;
  depositId: number;
  providerReference: string;
  pixCopyPaste: string;
  qrCodeText: string;
}) {
  const db = await requireDb();
  await db
    .update(pixDeposits)
    .set({
      providerReference: input.providerReference,
      pixCopyPaste: input.pixCopyPaste,
      qrCodeText: input.qrCodeText,
      status: "awaiting_payment",
    })
    .where(
      and(
        eq(pixDeposits.id, input.depositId),
        eq(pixDeposits.userId, input.userId),
        eq(pixDeposits.status, "created")
      )
    );
  return (
    await db
      .select()
      .from(pixDeposits)
      .where(
        and(
          eq(pixDeposits.id, input.depositId),
          eq(pixDeposits.userId, input.userId)
        )
      )
      .limit(1)
  )[0];
}

export async function settlePixDeposit(input: {
  userId: number;
  depositId: number;
  endToEndId: string;
  idempotencyKey: string;
}) {
  const db = await requireDb();
  return db.transaction(async tx => {
    await tx.execute(
      sql`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`
    );
    const deposit = (
      await tx
        .select()
        .from(pixDeposits)
        .where(
          and(
            eq(pixDeposits.id, input.depositId),
            eq(pixDeposits.userId, input.userId)
          )
        )
        .limit(1)
    )[0];
    if (!deposit) throw new Error("Depósito Pix não encontrado.");
    if (deposit.status === "paid") return deposit;
    if (deposit.status !== "awaiting_payment")
      throw new Error("Depósito Pix não pode ser liquidado no estado atual.");
    if (deposit.expiresAt.getTime() <= Date.now()) {
      await tx
        .update(pixDeposits)
        .set({ status: "expired" })
        .where(eq(pixDeposits.id, deposit.id));
      throw new Error("A cobrança Pix expirou. Gere um novo QR Code.");
    }
    await tx
      .insert(ledgerEntries)
      .values({
        userId: input.userId,
        pixDepositId: deposit.id,
        entryType: "pix_deposit",
        direction: "credit",
        account: "customer_brl_available",
        currency: "BRL",
        amount: deposit.amountBrl,
        idempotencyKey: `${input.idempotencyKey}:brl-credit`,
        metadata: JSON.stringify({
          endToEndId: input.endToEndId,
          mode: "sandbox",
        }),
      })
      .onDuplicateKeyUpdate({
        set: { idempotencyKey: `${input.idempotencyKey}:brl-credit` },
      });
    await tx
      .update(pixDeposits)
      .set({ status: "paid", endToEndId: input.endToEndId, paidAt: new Date() })
      .where(eq(pixDeposits.id, deposit.id));
    return (
      await tx
        .select()
        .from(pixDeposits)
        .where(eq(pixDeposits.id, deposit.id))
        .limit(1)
    )[0];
  });
}

export async function listPixDeposits(userId: number) {
  const db = await requireDb();
  return db
    .select()
    .from(pixDeposits)
    .where(eq(pixDeposits.userId, userId))
    .orderBy(desc(pixDeposits.createdAt));
}

export async function getPixDeposit(userId: number, depositId: number) {
  const db = await requireDb();
  return (
    (
      await db
        .select()
        .from(pixDeposits)
        .where(
          and(eq(pixDeposits.id, depositId), eq(pixDeposits.userId, userId))
        )
        .limit(1)
    )[0] ?? null
  );
}

export async function listOperationalPixDeposits() {
  const db = await requireDb();
  return db.select().from(pixDeposits).orderBy(desc(pixDeposits.createdAt));
}

export async function getAvailableBrlBalance(userId: number) {
  const deposits = await listPixDeposits(userId);
  return deposits
    .filter(item => item.status === "paid")
    .reduce((sum, item) => sum + Number(item.amountBrl), 0);
}

export async function createPurchaseQuote(input: {
  userId: number;
  quote: {
    amountBrl: number;
    referenceBtcBrl: number;
    executionBtcBrl: number;
    spreadBps: number;
    serviceFeeBrl: number;
    btcAmount: number;
  };
  idempotencyKey: string;
  expiresAt: Date;
}) {
  const db = await requireDb();
  const existing = (
    await db
      .select()
      .from(purchaseQuotes)
      .where(eq(purchaseQuotes.idempotencyKey, input.idempotencyKey))
      .limit(1)
  )[0];
  if (existing) return existing;

  await db.insert(purchaseQuotes).values({
    userId: input.userId,
    amountBrl: input.quote.amountBrl.toFixed(2),
    referenceBtcBrl: input.quote.referenceBtcBrl.toFixed(2),
    executionBtcBrl: input.quote.executionBtcBrl.toFixed(2),
    spreadBps: input.quote.spreadBps,
    serviceFeeBrl: input.quote.serviceFeeBrl.toFixed(2),
    btcAmount: input.quote.btcAmount.toFixed(8),
    idempotencyKey: input.idempotencyKey,
    expiresAt: input.expiresAt,
  });
  return (
    await db
      .select()
      .from(purchaseQuotes)
      .where(eq(purchaseQuotes.idempotencyKey, input.idempotencyKey))
      .limit(1)
  )[0];
}

export async function startSandboxPurchase(input: {
  userId: number;
  quoteId: number;
  idempotencyKey: string;
  paymentMethod: "pix" | "credit_card";
  paymentProvider: "sandbox" | "mercado_pago";
}) {
  const db = await requireDb();
  const existing = (
    await db
      .select()
      .from(purchases)
      .where(eq(purchases.externalReference, input.idempotencyKey))
      .limit(1)
  )[0];
  if (existing) return existing;

  const quote = (
    await db
      .select()
      .from(purchaseQuotes)
      .where(
        and(
          eq(purchaseQuotes.id, input.quoteId),
          eq(purchaseQuotes.userId, input.userId)
        )
      )
      .limit(1)
  )[0];
  if (!quote) throw new Error("Cotação não encontrada.");
  if (quote.status !== "active" || quote.expiresAt.getTime() <= Date.now())
    throw new Error("Cotação expirada. Gere uma nova cotação.");

  return db.transaction(async tx => {
    await tx.insert(purchases).values({
      userId: input.userId,
      quoteId: quote.id,
      externalReference: input.idempotencyKey,
      paymentMethod: input.paymentMethod,
      paymentProvider: input.paymentProvider,
      paymentStatus: "pending",
      amountBrl: quote.amountBrl,
      serviceFeeBrl: quote.serviceFeeBrl,
      btcAmount: quote.btcAmount,
      executionBtcBrl: quote.executionBtcBrl,
      status: "awaiting_payment",
      yieldStatus: "pending",
    });
    const purchase = (
      await tx
        .select()
        .from(purchases)
        .where(eq(purchases.externalReference, input.idempotencyKey))
        .limit(1)
    )[0];
    if (!purchase) throw new Error("Falha ao registrar a compra.");

    await tx
      .update(purchaseQuotes)
      .set({ status: "confirmed" })
      .where(eq(purchaseQuotes.id, quote.id));
    return purchase;
  });
}

export async function attachPurchasePayment(input: {
  userId: number;
  purchaseId: number;
  paymentReference: string;
  paymentStatus: "pending" | "approved";
  checkoutUrl: string | null;
}) {
  const db = await requireDb();
  await db
    .update(purchases)
    .set({
      paymentReference: input.paymentReference,
      paymentStatus: input.paymentStatus,
      checkoutUrl: input.checkoutUrl,
      status:
        input.paymentStatus === "approved" ? "processing" : "awaiting_payment",
    })
    .where(
      and(
        eq(purchases.id, input.purchaseId),
        eq(purchases.userId, input.userId),
        eq(purchases.status, "awaiting_payment")
      )
    );
  return (
    await db
      .select()
      .from(purchases)
      .where(
        and(
          eq(purchases.id, input.purchaseId),
          eq(purchases.userId, input.userId)
        )
      )
      .limit(1)
  )[0];
}

export async function getPurchaseById(purchaseId: number) {
  const db = await requireDb();
  return (
    (
      await db
        .select()
        .from(purchases)
        .where(eq(purchases.id, purchaseId))
        .limit(1)
    )[0] ?? null
  );
}

export async function approvePurchasePayment(input: {
  purchaseId: number;
  paymentReference: string;
}) {
  const db = await requireDb();
  return db.transaction(async tx => {
    const purchase = (
      await tx
        .select()
        .from(purchases)
        .where(eq(purchases.id, input.purchaseId))
        .limit(1)
    )[0];
    if (!purchase) throw new Error("Compra não encontrada para conciliação.");
    if (
      purchase.paymentReference &&
      purchase.paymentReference !== input.paymentReference &&
      purchase.paymentProvider !== "mercado_pago"
    ) {
      throw new Error("Referência de pagamento não corresponde à compra.");
    }
    if (purchase.status === "settled") return purchase;
    if (
      purchase.status !== "awaiting_payment" &&
      purchase.status !== "processing"
    )
      throw new Error("Compra não pode receber aprovação no estado atual.");
    await tx
      .update(purchases)
      .set({
        paymentReference: input.paymentReference,
        paymentStatus: "approved",
        status: "processing",
      })
      .where(eq(purchases.id, input.purchaseId));
    return (
      await tx
        .select()
        .from(purchases)
        .where(eq(purchases.id, input.purchaseId))
        .limit(1)
    )[0];
  });
}

export async function rejectPurchasePayment(input: {
  purchaseId: number;
  paymentReference: string;
}) {
  const db = await requireDb();
  await db
    .update(purchases)
    .set({
      paymentReference: input.paymentReference,
      paymentStatus: "rejected",
      status: "failed",
    })
    .where(
      and(
        eq(purchases.id, input.purchaseId),
        eq(purchases.status, "awaiting_payment")
      )
    );
}

export async function createBtcLiquiditySettlement(input: {
  purchaseId: number;
  userId: number;
  liquidity: {
    provider: "sandbox_binance" | "binance";
    mode: "sandbox" | "test" | "production";
    amountBrl: string;
    btcAmount: string;
    executionBtcBrl: string;
    orderId: string;
  };
  idempotencyKey: string;
}) {
  const db = await requireDb();
  const wallet = await getPrimaryCustomerStacksWallet(input.userId, "testnet");
  const existing = (
    await db
      .select()
      .from(btcLiquiditySettlements)
      .where(eq(btcLiquiditySettlements.idempotencyKey, input.idempotencyKey))
      .limit(1)
  )[0];
  if (existing) {
    if (
      existing.userId !== input.userId ||
      existing.purchaseId !== input.purchaseId
    )
      throw new Error("A chave idempotente já pertence a outra liquidação.");
    return existing;
  }
  const status = wallet ? "stacks_pending" : "blocked";
  const blockerReason = wallet
    ? null
    : "Cadastre uma carteira pública Stacks testnet antes de continuar a saga.";
  const settlement = await db
    .insert(btcLiquiditySettlements)
    .values({
      purchaseId: input.purchaseId,
      userId: input.userId,
      customerWalletId: wallet?.id ?? null,
      provider: input.liquidity.provider,
      mode: input.liquidity.mode,
      network: "testnet",
      status,
      amountBrl: input.liquidity.amountBrl,
      btcAmount: input.liquidity.btcAmount,
      executionBtcBrl: input.liquidity.executionBtcBrl,
      externalOrderId: input.liquidity.orderId,
      blockerReason,
      idempotencyKey: input.idempotencyKey,
      liquiditySettledAt: new Date(),
    })
    .onDuplicateKeyUpdate({ set: { idempotencyKey: input.idempotencyKey } });
  const saved = (
    await db
      .select()
      .from(btcLiquiditySettlements)
      .where(eq(btcLiquiditySettlements.idempotencyKey, input.idempotencyKey))
      .limit(1)
  )[0];
  if (!saved)
    throw new Error("Não foi possível persistir a liquidação de liquidez.");
  await recordProviderEvent({
    provider: input.liquidity.provider,
    eventType: "btc.liquidity.order.settled",
    externalId: input.liquidity.orderId,
    idempotencyKey: `${input.idempotencyKey}:provider-event`,
    payload: {
      purchaseId: input.purchaseId,
      amountBrl: input.liquidity.amountBrl,
      btcAmount: input.liquidity.btcAmount,
      symbol: "BTCBRL",
      orderId: input.liquidity.orderId,
      mode: input.liquidity.mode,
      customerWalletAddress: wallet?.address ?? null,
      nextStep: status === "stacks_pending" ? "stacks" : "wallet_required",
    },
  });
  return saved;
}

export async function listBtcLiquiditySettlements(userId: number) {
  const db = await requireDb();
  return db
    .select()
    .from(btcLiquiditySettlements)
    .where(eq(btcLiquiditySettlements.userId, userId))
    .orderBy(desc(btcLiquiditySettlements.createdAt));
}

export async function listOperationalBtcLiquiditySettlements() {
  const db = await requireDb();
  return db
    .select()
    .from(btcLiquiditySettlements)
    .orderBy(desc(btcLiquiditySettlements.createdAt));
}

export async function settleSandboxPurchase(input: {
  userId: number;
  purchaseId: number;
  idempotencyKey: string;
}) {
  const db = await requireDb();
  const purchase = (
    await db
      .select()
      .from(purchases)
      .where(
        and(
          eq(purchases.id, input.purchaseId),
          eq(purchases.userId, input.userId)
        )
      )
      .limit(1)
  )[0];
  if (!purchase) throw new Error("Compra não encontrada.");
  if (purchase.status === "settled" && purchase.yieldStatus === "active")
    return purchase;
  if (purchase.status !== "processing")
    throw new Error("Compra não pode ser liquidada no estado atual.");

  return db.transaction(async tx => {
    await tx.insert(ledgerEntries).values([
      {
        userId: input.userId,
        purchaseId: input.purchaseId,
        entryType: "customer_cash_in",
        direction: "credit",
        account: "customer_brl_clearing",
        currency: "BRL",
        amount: purchase.amountBrl,
        idempotencyKey: `${input.idempotencyKey}:cash-in`,
        metadata: JSON.stringify({ mode: "sandbox" }),
      },
      {
        userId: input.userId,
        purchaseId: input.purchaseId,
        entryType: "fee_revenue",
        direction: "credit",
        account: "organization_fee_revenue",
        currency: "BRL",
        amount: purchase.serviceFeeBrl,
        idempotencyKey: `${input.idempotencyKey}:fee`,
        metadata: JSON.stringify({ fee: "service", mode: "sandbox" }),
      },
      {
        userId: input.userId,
        purchaseId: input.purchaseId,
        entryType: "customer_position",
        direction: "credit",
        account: "customer_btc_position",
        currency: "BTC",
        amount: purchase.btcAmount,
        idempotencyKey: `${input.idempotencyKey}:position`,
        metadata: JSON.stringify({ yieldStatus: "active", mode: "sandbox" }),
      },
    ]);
    await tx
      .update(purchases)
      .set({ status: "settled", yieldStatus: "active", settledAt: new Date() })
      .where(eq(purchases.id, input.purchaseId));
    return (
      await tx
        .select()
        .from(purchases)
        .where(eq(purchases.id, input.purchaseId))
        .limit(1)
    )[0];
  });
}

export async function failSandboxPurchase(userId: number, purchaseId: number) {
  const db = await requireDb();
  await db
    .update(purchases)
    .set({ status: "failed", yieldStatus: "pending" })
    .where(
      and(
        eq(purchases.id, purchaseId),
        eq(purchases.userId, userId),
        eq(purchases.status, "processing")
      )
    );
}

export async function listPurchases(userId: number) {
  const db = await requireDb();
  return db
    .select()
    .from(purchases)
    .where(eq(purchases.userId, userId))
    .orderBy(desc(purchases.createdAt));
}

export async function listLedger(userId: number) {
  const db = await requireDb();
  return db
    .select()
    .from(ledgerEntries)
    .where(eq(ledgerEntries.userId, userId))
    .orderBy(desc(ledgerEntries.createdAt));
}

export async function listOperationalLedger() {
  const db = await requireDb();
  return db.select().from(ledgerEntries).orderBy(desc(ledgerEntries.createdAt));
}

async function loadYieldExitAssessment(
  executor: any,
  userId: number,
  requestedBtc?: string | number
) {
  const [positionRows, redemptionRows, allocationRows, accrualRows] =
    await Promise.all([
      executor
        .select({
          id: purchases.id,
          btcAmount: purchases.btcAmount,
          settledAt: purchases.settledAt,
          status: purchases.status,
        })
        .from(purchases)
        .where(eq(purchases.userId, userId)),
      executor
        .select({
          id: redemptions.id,
          btcAmount: redemptions.btcAmount,
          status: redemptions.status,
          requestedAt: redemptions.requestedAt,
        })
        .from(redemptions)
        .where(eq(redemptions.userId, userId)),
      executor
        .select({
          redemptionId: redemptionPositionAllocations.redemptionId,
          purchaseId: redemptionPositionAllocations.purchaseId,
          principalBtcAmount: redemptionPositionAllocations.principalBtcAmount,
          yieldBtcAmount: redemptionPositionAllocations.yieldBtcAmount,
          forfeitedYieldBtcAmount:
            redemptionPositionAllocations.forfeitedYieldBtcAmount,
        })
        .from(redemptionPositionAllocations)
        .innerJoin(
          redemptions,
          eq(redemptions.id, redemptionPositionAllocations.redemptionId)
        )
        .where(eq(redemptions.userId, userId)),
      executor
        .select({
          purchaseId: ledgerEntries.purchaseId,
          amountBtc: ledgerEntries.amount,
          direction: ledgerEntries.direction,
        })
        .from(ledgerEntries)
        .where(
          and(
            eq(ledgerEntries.userId, userId),
            eq(ledgerEntries.entryType, "yield_accrual"),
            eq(ledgerEntries.currency, "BTC")
          )
        ),
    ]);

  const accruals: YieldAccrual[] = accrualRows
    .filter((row: { purchaseId: number | null }) => row.purchaseId !== null)
    .map((row: { purchaseId: number | null; amountBtc: string; direction: "credit" | "debit" }) => ({
      purchaseId: row.purchaseId!,
      amountBtc: row.amountBtc,
      direction: row.direction,
    }));
  const priorAllocations: YieldPositionAllocation[] = allocationRows;

  return calculateYieldExitAssessment({
    positions: positionRows,
    redemptions: redemptionRows,
    priorAllocations,
    accruals,
    requestedBtc,
  });
}

export async function getYieldLockSummary(userId: number) {
  const db = await requireDb();
  const assessment = await loadYieldExitAssessment(db, userId);
  return {
    availableBtc: Number(assessment.availableBtc),
    redeemableWithoutForfeitureBtc: Number(
      assessment.redeemableWithoutForfeitureBtc
    ),
    earlyExitPrincipalBtc: Number(assessment.earlyExitPrincipalBtc),
    nextMaturityAt: assessment.nextMaturityAt,
    lockPeriodDays: 90,
  };
}

export async function getAvailableBtcBalance(userId: number) {
  const assessment = await getYieldLockSummary(userId);
  return assessment.availableBtc;
}

export async function createRedemptionQuote(input: {
  userId: number;
  quote: {
    btcAmount: number;
    referenceBtcBrl: number;
    grossBrl: number;
    protocolFeeBps: number;
    protocolFeeBrl: number;
    conversionPixFeeBps: number;
    conversionPixFeeBrl: number;
    netBrl: number;
  };
  idempotencyKey: string;
  expiresAt: Date;
}) {
  const db = await requireDb();
  const existing = (
    await db
      .select()
      .from(redemptionQuotes)
      .where(eq(redemptionQuotes.idempotencyKey, input.idempotencyKey))
      .limit(1)
  )[0];
  if (existing) {
    if (existing.userId !== input.userId)
      throw new Error("Chave idempotente já pertence a outro usuário.");
    if (existing.btcAmount !== input.quote.btcAmount.toFixed(8))
      throw new Error("Chave idempotente não corresponde à quantidade cotada.");
    const lockPreview = await loadYieldExitAssessment(db, input.userId, existing.btcAmount);
    return {
      ...existing,
      earlyExit: lockPreview.earlyExit,
      earlyExitBtcAmount: lockPreview.earlyExitBtcAmount,
      yieldForfeitedBtc: lockPreview.yieldForfeitedBtc,
      nextMaturityAt: lockPreview.nextMaturityAt,
    };
  }

  const lockPreview = await loadYieldExitAssessment(db, input.userId, input.quote.btcAmount);
  await db.insert(redemptionQuotes).values({
    userId: input.userId,
    btcAmount: input.quote.btcAmount.toFixed(8),
    referenceBtcBrl: input.quote.referenceBtcBrl.toFixed(2),
    grossBrl: input.quote.grossBrl.toFixed(2),
    protocolFeeBps: input.quote.protocolFeeBps,
    protocolFeeBrl: input.quote.protocolFeeBrl.toFixed(2),
    conversionPixFeeBps: input.quote.conversionPixFeeBps,
    conversionPixFeeBrl: input.quote.conversionPixFeeBrl.toFixed(2),
    netBrl: input.quote.netBrl.toFixed(2),
    idempotencyKey: input.idempotencyKey,
    expiresAt: input.expiresAt,
  });
  const stored = (
    await db
      .select()
      .from(redemptionQuotes)
      .where(eq(redemptionQuotes.idempotencyKey, input.idempotencyKey))
      .limit(1)
  )[0];
  return {
    ...stored,
    earlyExit: lockPreview.earlyExit,
    earlyExitBtcAmount: lockPreview.earlyExitBtcAmount,
    yieldForfeitedBtc: lockPreview.yieldForfeitedBtc,
    nextMaturityAt: lockPreview.nextMaturityAt,
  };
}

export async function startSandboxRedemption(input: {
  userId: number;
  quoteId: number;
  idempotencyKey: string;
  earlyExitAccepted: boolean;
  exitPreview: {
    earlyExitBtcAmount: string;
    yieldForfeitedBtc: string;
  };
}) {
  const db = await requireDb();
  const existing = (
    await db
      .select()
      .from(redemptions)
      .where(eq(redemptions.externalReference, input.idempotencyKey))
      .limit(1)
  )[0];
  if (existing) {
    if (existing.userId !== input.userId || existing.quoteId !== input.quoteId)
      throw new Error("Chave idempotente não corresponde a este resgate.");
    return { ...existing, startedNow: false };
  }

  // TiDB/MySQL may pin the default REPEATABLE READ snapshot before this
  // transaction waits on the user lock. READ COMMITTED makes subsequent
  // position and allocation reads observe the preceding committed reservation.
  return db.transaction(async tx => {
    await tx.execute(
      sql`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`
    );
    const concurrentExisting = (
      await tx
        .select()
        .from(redemptions)
        .where(eq(redemptions.externalReference, input.idempotencyKey))
        .limit(1)
    )[0];
    if (concurrentExisting) {
      if (
        concurrentExisting.userId !== input.userId ||
        concurrentExisting.quoteId !== input.quoteId
      )
        throw new Error("Chave idempotente não corresponde a este resgate.");
      return { ...concurrentExisting, startedNow: false };
    }
    const quote = (
      await tx
        .select()
        .from(redemptionQuotes)
        .where(
          and(
            eq(redemptionQuotes.id, input.quoteId),
            eq(redemptionQuotes.userId, input.userId)
          )
        )
        .limit(1)
    )[0];
    if (!quote) throw new Error("Cotação de resgate não encontrada.");
    if (quote.status !== "active" || quote.expiresAt.getTime() <= Date.now())
      throw new Error("Cotação expirada. Gere uma nova cotação.");
    const profile = (
      await tx
        .select()
        .from(customerProfiles)
        .where(eq(customerProfiles.userId, input.userId))
        .limit(1)
    )[0];
    if (
      !profile ||
      profile.verificationStatus !== "verified" ||
      !profile.pixOwnershipConfirmed ||
      !profile.pixAccountMasked
    ) {
      throw new Error("Conta Pix de mesma titularidade não verificada.");
    }

    const exitAssessment = await loadYieldExitAssessment(
      tx,
      input.userId,
      quote.btcAmount
    );
    if (
      exitAssessment.earlyExitBtcAmount !== input.exitPreview.earlyExitBtcAmount ||
      exitAssessment.yieldForfeitedBtc !== input.exitPreview.yieldForfeitedBtc
    ) {
      throw new Error(
        "O saldo ou o rendimento acumulado mudou desde a cotação. Gere uma nova cotação e revise novamente antes de confirmar."
      );
    }
    if (exitAssessment.earlyExit && !input.earlyExitAccepted) {
      throw new Error(
        "Este resgate sai antes dos 90 dias. Confirme que aceita perder todo o rendimento acumulado dos lotes antecipados."
      );
    }

    await tx.insert(redemptions).values({
      userId: input.userId,
      quoteId: quote.id,
      externalReference: input.idempotencyKey,
      btcAmount: quote.btcAmount,
      grossBrl: quote.grossBrl,
      protocolFeeBrl: quote.protocolFeeBrl,
      conversionPixFeeBrl: quote.conversionPixFeeBrl,
      netBrl: quote.netBrl,
      pixDestinationMasked: profile.pixAccountMasked,
      earlyExitAccepted: exitAssessment.earlyExit && input.earlyExitAccepted,
      earlyExitPrincipalBtc: exitAssessment.earlyExitBtcAmount,
      yieldForfeitedBtc: exitAssessment.yieldForfeitedBtc,
      status: "processing",
      stage: "reserved",
    });
    const savedRedemption = (
      await tx
        .select()
        .from(redemptions)
        .where(eq(redemptions.externalReference, input.idempotencyKey))
        .limit(1)
    )[0];
    if (!savedRedemption)
      throw new Error("Falha ao reservar a posição do cliente.");
    if (exitAssessment.allocations.length > 0) {
      await tx.insert(redemptionPositionAllocations).values(
        exitAssessment.allocations.map(allocation => ({
          redemptionId: savedRedemption.id,
          purchaseId: allocation.purchaseId,
          principalBtcAmount: allocation.principalBtcAmount,
          yieldBtcAmount: allocation.yieldBtcAmount,
          forfeitedYieldBtcAmount: allocation.forfeitedYieldBtcAmount,
          earlyExit: allocation.earlyExit,
          maturityAt: allocation.maturityAt,
          idempotencyKey: `${input.idempotencyKey}:purchase-${allocation.purchaseId}`,
        }))
      );
    }
    await tx
      .update(redemptionQuotes)
      .set({ status: "confirmed" })
      .where(eq(redemptionQuotes.id, quote.id));
    return { ...savedRedemption, startedNow: true };
  }, { isolationLevel: "read committed" });
}

export async function advanceSandboxRedemption(input: {
  userId: number;
  redemptionId: number;
  stage: "protocol_exit" | "conversion" | "pix";
  externalReference: string;
}) {
  const db = await requireDb();
  const condition = and(
    eq(redemptions.id, input.redemptionId),
    eq(redemptions.userId, input.userId),
    eq(redemptions.status, "processing")
  );
  if (input.stage === "protocol_exit") {
    await db
      .update(redemptions)
      .set({
        stage: "protocol_exit",
        protocolExitReference: input.externalReference,
      })
      .where(condition);
  } else if (input.stage === "conversion") {
    await db
      .update(redemptions)
      .set({
        stage: "conversion",
        conversionReference: input.externalReference,
      })
      .where(condition);
  } else {
    await db
      .update(redemptions)
      .set({ stage: "pix", pixEndToEndId: input.externalReference })
      .where(condition);
  }
  return (
    await db
      .select()
      .from(redemptions)
      .where(
        and(
          eq(redemptions.id, input.redemptionId),
          eq(redemptions.userId, input.userId)
        )
      )
      .limit(1)
  )[0];
}

export async function settleSandboxRedemption(input: {
  userId: number;
  redemptionId: number;
  idempotencyKey: string;
}) {
  const db = await requireDb();
  return db.transaction(async tx => {
    await tx.execute(
      sql`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`
    );
    const redemption = (
      await tx
        .select()
        .from(redemptions)
        .where(
          and(
            eq(redemptions.id, input.redemptionId),
            eq(redemptions.userId, input.userId)
          )
        )
      .limit(1)
    )[0];
    if (!redemption) throw new Error("Resgate não encontrado.");
    if (redemption.status === "settled") return redemption;
    if (redemption.status !== "processing" || redemption.stage !== "pix")
      throw new Error("Resgate não pode ser liquidado no estado atual.");

    const allocations = await tx
      .select()
      .from(redemptionPositionAllocations)
      .where(eq(redemptionPositionAllocations.redemptionId, redemption.id));
    const positionExitEntries = allocations
      .filter(allocation => Number(allocation.principalBtcAmount) > 0)
      .map(allocation => ({
        userId: input.userId,
        purchaseId: allocation.purchaseId,
        redemptionId: redemption.id,
        entryType: "yield_exit" as const,
        direction: "debit" as const,
        account: "customer_btc_position",
        currency: "BTC" as const,
        amount: allocation.principalBtcAmount,
        idempotencyKey: `${input.idempotencyKey}:principal-exit-${allocation.purchaseId}`,
        metadata: JSON.stringify({
          mode: "sandbox",
          lockPeriodDays: 90,
          earlyExit: allocation.earlyExit,
          maturityAt: allocation.maturityAt?.toISOString() ?? null,
        }),
      }));
    // Legacy in-flight requests keep their original terms and principal-only
    // accounting; no retroactive forfeiture without explicit consent.
    const legacyPositionExitEntries = allocations.length === 0 ? [{
      userId: input.userId,
      redemptionId: redemption.id,
      entryType: "yield_exit" as const,
      direction: "debit" as const,
      account: "customer_btc_position",
      currency: "BTC" as const,
      amount: redemption.btcAmount,
      idempotencyKey: `${input.idempotencyKey}:position-exit`,
      metadata: JSON.stringify({ mode: "sandbox", legacy: true }),
    }] : [];
    const paidYieldEntries = allocations
      .filter(allocation => Number(allocation.yieldBtcAmount) > 0)
      .map(allocation => ({
        userId: input.userId,
        purchaseId: allocation.purchaseId,
        redemptionId: redemption.id,
        entryType: "yield_exit" as const,
        direction: "debit" as const,
        account: "customer_yield_accrued",
        currency: "BTC" as const,
        amount: allocation.yieldBtcAmount,
        idempotencyKey: `${input.idempotencyKey}:yield-paid-${allocation.purchaseId}`,
        metadata: JSON.stringify({
          mode: "sandbox",
          lockPeriodDays: 90,
          earlyExit: false,
          maturityAt: allocation.maturityAt?.toISOString() ?? null,
        }),
      }));
    const forfeitedYieldEntries = allocations
      .filter(allocation => Number(allocation.forfeitedYieldBtcAmount) > 0)
      .map(allocation => ({
        userId: input.userId,
        purchaseId: allocation.purchaseId,
        redemptionId: redemption.id,
        entryType: "yield_exit" as const,
        direction: "debit" as const,
        account: "customer_yield_accrued",
        currency: "BTC" as const,
        amount: allocation.forfeitedYieldBtcAmount,
        idempotencyKey: `${input.idempotencyKey}:yield-forfeited-${allocation.purchaseId}`,
        metadata: JSON.stringify({
          mode: "sandbox",
          lockPeriodDays: 90,
          earlyExit: true,
          reason: "early_exit_before_90_days",
          maturityAt: allocation.maturityAt?.toISOString() ?? null,
        }),
      }));
    await tx.insert(ledgerEntries).values([
      ...legacyPositionExitEntries,
      ...positionExitEntries,
      ...paidYieldEntries,
      ...forfeitedYieldEntries,
      {
        userId: input.userId,
        redemptionId: redemption.id,
        entryType: "sell_btc",
        direction: "credit",
        account: "customer_brl_redemption",
        currency: "BRL",
        amount: redemption.grossBrl,
        idempotencyKey: `${input.idempotencyKey}:conversion`,
        metadata: JSON.stringify({ mode: "sandbox" }),
      },
      {
        userId: input.userId,
        redemptionId: redemption.id,
        entryType: "provider_cost",
        direction: "debit",
        account: "protocol_redemption_cost",
        currency: "BRL",
        amount: redemption.protocolFeeBrl,
        idempotencyKey: `${input.idempotencyKey}:protocol-fee`,
        metadata: JSON.stringify({ mode: "sandbox" }),
      },
      {
        userId: input.userId,
        redemptionId: redemption.id,
        entryType: "fee_revenue",
        direction: "credit",
        account: "organization_redemption_fee",
        currency: "BRL",
        amount: redemption.conversionPixFeeBrl,
        idempotencyKey: `${input.idempotencyKey}:service-fee`,
        metadata: JSON.stringify({ mode: "sandbox" }),
      },
      {
        userId: input.userId,
        redemptionId: redemption.id,
        entryType: "pix_out",
        direction: "debit",
        account: "customer_brl_redemption",
        currency: "BRL",
        amount: redemption.netBrl,
        idempotencyKey: `${input.idempotencyKey}:pix-out`,
        metadata: JSON.stringify({
          destination: redemption.pixDestinationMasked,
          endToEndId: redemption.pixEndToEndId,
          mode: "sandbox",
        }),
      },
    ]);
    await tx
      .update(redemptions)
      .set({ status: "settled", stage: "completed", settledAt: new Date() })
      .where(eq(redemptions.id, redemption.id));
    return (
      await tx
        .select()
        .from(redemptions)
        .where(eq(redemptions.id, redemption.id))
        .limit(1)
    )[0];
  });
}

export async function failSandboxRedemption(
  userId: number,
  redemptionId: number,
  reason: string,
  manualReview: boolean
) {
  const db = await requireDb();
  await db
    .update(redemptions)
    .set({
      status: manualReview ? "manual_review" : "failed",
      failureReason: reason.slice(0, 2_000),
    })
    .where(
      and(
        eq(redemptions.id, redemptionId),
        eq(redemptions.userId, userId),
        eq(redemptions.status, "processing")
      )
    );
}

export async function listRedemptions(userId: number) {
  const db = await requireDb();
  return db
    .select()
    .from(redemptions)
    .where(eq(redemptions.userId, userId))
    .orderBy(desc(redemptions.createdAt));
}

export async function listOperationalRedemptions() {
  const db = await requireDb();
  return db.select().from(redemptions).orderBy(desc(redemptions.createdAt));
}

export async function getTreasurySettings(ownerUserId: number) {
  const db = await requireDb();
  const existing = (
    await db
      .select()
      .from(treasurySettings)
      .where(eq(treasurySettings.ownerUserId, ownerUserId))
      .limit(1)
  )[0];
  if (existing) return existing;
  await db.insert(treasurySettings).values({ ownerUserId });
  return (
    await db
      .select()
      .from(treasurySettings)
      .where(eq(treasurySettings.ownerUserId, ownerUserId))
      .limit(1)
  )[0];
}

export async function setDailyReconciliationTaskUid(
  ownerUserId: number,
  taskUid: string
) {
  const db = await requireDb();
  await getTreasurySettings(ownerUserId);
  await db
    .update(treasurySettings)
    .set({ dailyReconciliationTaskUid: taskUid })
    .where(eq(treasurySettings.ownerUserId, ownerUserId));
  return getTreasurySettings(ownerUserId);
}

export async function claimDailyReconciliationTask(ownerUserId: number) {
  const db = await requireDb();
  return db.transaction(async tx => {
    await tx.execute(
      sql`SELECT id FROM treasury_settings WHERE ownerUserId = ${ownerUserId} FOR UPDATE`
    );
    const settings = (
      await tx
        .select()
        .from(treasurySettings)
        .where(eq(treasurySettings.ownerUserId, ownerUserId))
        .limit(1)
    )[0];
    if (!settings)
      throw new Error("Configuração de tesouraria não encontrada.");
    if (settings.dailyReconciliationTaskUid)
      throw new Error(
        "A reconciliação diária já está sendo configurada ou está ativa."
      );
    await tx
      .update(treasurySettings)
      .set({ dailyReconciliationTaskUid: "__provisioning__" })
      .where(eq(treasurySettings.ownerUserId, ownerUserId));
    return settings;
  });
}

export async function clearDailyReconciliationTaskClaim(ownerUserId: number) {
  const db = await requireDb();
  await db
    .update(treasurySettings)
    .set({ dailyReconciliationTaskUid: null })
    .where(
      and(
        eq(treasurySettings.ownerUserId, ownerUserId),
        eq(treasurySettings.dailyReconciliationTaskUid, "__provisioning__")
      )
    );
}

export async function getTreasurySettingsByReconciliationTask(taskUid: string) {
  const db = await requireDb();
  return (
    await db
      .select()
      .from(treasurySettings)
      .where(eq(treasurySettings.dailyReconciliationTaskUid, taskUid))
      .limit(1)
  )[0];
}

export async function updateTreasurySettings(input: {
  ownerUserId: number;
  organizationName: string;
  stacksWalletAddress: string | null;
  personalProfitWalletAddress: string | null;
  conversionPartner: string;
  conversionPartnerStatus:
    | "not_selected"
    | "due_diligence"
    | "contracted"
    | "active";
  distributionAsset: "STX" | "sBTC" | "stBTC";
  cadence: "daily" | "weekly" | "monthly";
  approvalMode: "manual" | "multisig" | "automatic";
  network: "testnet" | "mainnet";
  taxReserveBps: number;
  operationalReserveBps: number;
}) {
  const db = await requireDb();
  await getTreasurySettings(input.ownerUserId);
  const stacksWalletAddress =
    input.stacksWalletAddress?.trim().toUpperCase() || null;
  const personalProfitWalletAddress =
    input.personalProfitWalletAddress?.trim().toUpperCase() || null;
  const walletIsValid = stacksWalletAddress
    ? isValidStacksAddress(stacksWalletAddress, input.network)
    : false;
  const profitWalletIsValid =
    !personalProfitWalletAddress ||
    isValidStacksAddress(personalProfitWalletAddress, input.network);
  if (!profitWalletIsValid)
    throw new Error(
      "Carteira dedicada de lucros inválida para a rede escolhida."
    );
  if (
    personalProfitWalletAddress &&
    personalProfitWalletAddress === stacksWalletAddress
  ) {
    throw new Error(
      "A conta de lucros stBTC precisa usar uma carteira diferente da carteira operacional."
    );
  }
  if (
    input.conversionPartner === "not_selected" &&
    input.conversionPartnerStatus !== "not_selected"
  )
    throw new Error("Selecione um parceiro antes de avançar a diligência.");
  if (
    input.conversionPartner === "Mercado Pago" &&
    input.conversionPartnerStatus === "active"
  )
    throw new Error(
      "Mercado Pago está limitado ao trilho Pix e não pode executar BRL → BTC."
    );
  await db
    .update(treasurySettings)
    .set({
      organizationName: input.organizationName,
      stacksWalletAddress,
      personalProfitWalletAddress,
      conversionPartner:
        input.conversionPartner.trim().slice(0, 120) || "not_selected",
      conversionPartnerStatus: input.conversionPartnerStatus,
      distributionAsset: input.distributionAsset,
      cadence: input.cadence,
      approvalMode: input.approvalMode,
      network: input.network,
      taxReserveBps: input.taxReserveBps,
      operationalReserveBps: input.operationalReserveBps,
      distributionShareBps: 10000,
      status: walletIsValid ? "ready" : "draft",
    })
    .where(eq(treasurySettings.ownerUserId, input.ownerUserId));
  return getTreasurySettings(input.ownerUserId);
}

export async function createProfitDistribution(
  ownerUserId: number,
  periodKey: string,
  idempotencyKey: string
) {
  const db = await requireDb();
  const existingPeriod = (
    await db
      .select()
      .from(profitDistributions)
      .where(
        and(
          eq(profitDistributions.ownerUserId, ownerUserId),
          eq(profitDistributions.periodKey, periodKey)
        )
      )
      .limit(1)
  )[0];
  if (existingPeriod) return existingPeriod;
  const existing = (
    await db
      .select()
      .from(profitDistributions)
      .where(eq(profitDistributions.idempotencyKey, idempotencyKey))
      .limit(1)
  )[0];
  if (existing) return existing;

  const settings = await getTreasurySettings(ownerUserId);
  if (!settings) throw new Error("Configuração de tesouraria indisponível.");
  const ledger = (await db.select().from(ledgerEntries)).filter(
    entry => entry.createdAt.toISOString().slice(0, 7) === periodKey
  );
  const grossRevenueBrl = ledger
    .filter(
      entry => entry.entryType === "fee_revenue" && entry.currency === "BRL"
    )
    .reduce((sum, entry) => sum + Number(entry.amount), 0);
  const providerCostsBrl = ledger
    .filter(
      entry => entry.entryType === "provider_cost" && entry.currency === "BRL"
    )
    .reduce((sum, entry) => sum + Number(entry.amount), 0);
  const calculation = calculateDistributableProfit({
    grossRevenueBrl,
    providerCostsBrl,
    taxReserveBps: settings.taxReserveBps,
    operationalReserveBps: settings.operationalReserveBps,
    distributionShareBps: settings.distributionShareBps,
  });
  const walletReady =
    Boolean(settings.stacksWalletAddress) &&
    isValidStacksAddress(settings.stacksWalletAddress ?? "", settings.network);
  const status =
    walletReady && settings.status === "ready" ? "pending_approval" : "blocked";

  await db.insert(profitDistributions).values({
    ownerUserId,
    periodKey,
    grossRevenueBrl: calculation.grossRevenueBrl.toFixed(2),
    providerCostsBrl: calculation.providerCostsBrl.toFixed(2),
    taxReserveBrl: calculation.taxReserveBrl.toFixed(2),
    operationalReserveBrl: calculation.operationalReserveBrl.toFixed(2),
    distributableProfitBrl: calculation.distributableProfitBrl.toFixed(2),
    distributionAsset: settings.distributionAsset,
    estimatedAssetAmount: estimateDistributionAsset(
      calculation.distributableProfitBrl,
      settings.distributionAsset
    ).toFixed(8),
    stacksWalletAddress: settings.stacksWalletAddress,
    status,
    idempotencyKey,
  });
  return (
    await db
      .select()
      .from(profitDistributions)
      .where(eq(profitDistributions.idempotencyKey, idempotencyKey))
      .limit(1)
  )[0];
}

export async function approveSandboxDistribution(
  ownerUserId: number,
  distributionId: number
) {
  const db = await requireDb();
  const distribution = (
    await db
      .select()
      .from(profitDistributions)
      .where(
        and(
          eq(profitDistributions.id, distributionId),
          eq(profitDistributions.ownerUserId, ownerUserId)
        )
      )
      .limit(1)
  )[0];
  if (!distribution) throw new Error("Distribuição não encontrada.");
  if (distribution.distributionAsset === "stBTC") {
    throw new Error(
      "Sweeps stBTC exigem duas aprovações administrativas distintas."
    );
  }
  if (distribution.status === "blocked")
    throw new Error("Configure uma carteira Stacks válida antes de aprovar.");
  if (distribution.status === "simulated_sent") return distribution;
  const transactionId = `sandbox-${distribution.id}-${distribution.periodKey}`;
  await db.transaction(async tx => {
    await tx.execute(
      sql`SELECT id FROM profit_distributions WHERE id = ${distribution.id} FOR UPDATE`
    );
    const current = (
      await tx
        .select()
        .from(profitDistributions)
        .where(eq(profitDistributions.id, distribution.id))
        .limit(1)
    )[0];
    if (!current || current.status === "simulated_sent") return;
    await tx
      .update(profitDistributions)
      .set({ status: "simulated_sent", transactionId, approvedAt: new Date() })
      .where(eq(profitDistributions.id, distribution.id));
    await tx.insert(ledgerEntries).values({
      userId: ownerUserId,
      entryType: "profit_distribution",
      direction: "debit",
      account: "organization_distributable_profit",
      currency: distribution.distributionAsset,
      amount: distribution.estimatedAssetAmount,
      idempotencyKey: `profit-distribution:${distribution.id}`,
      metadata: JSON.stringify({
        wallet: distribution.stacksWalletAddress,
        transactionId,
        mode: "sandbox",
      }),
    });
  });
  return (
    await db
      .select()
      .from(profitDistributions)
      .where(eq(profitDistributions.id, distributionId))
      .limit(1)
  )[0];
}

export async function createProfitCapitalSweep(
  ownerUserId: number,
  distributionId: number,
  idempotencyKey: string
) {
  const db = await requireDb();
  const settings = await getTreasurySettings(ownerUserId);
  return db.transaction(async tx => {
    await tx.execute(
      sql`SELECT id FROM profit_distributions WHERE id = ${distributionId} FOR UPDATE`
    );
    const distribution = (
      await tx
        .select()
        .from(profitDistributions)
        .where(
          and(
            eq(profitDistributions.id, distributionId),
            eq(profitDistributions.ownerUserId, ownerUserId)
          )
        )
        .limit(1)
    )[0];
    if (!distribution) throw new Error("Fechamento de lucro não encontrado.");
    const existing =
      (
        await tx
          .select()
          .from(profitCapitalSweeps)
          .where(
            and(
              eq(profitCapitalSweeps.profitDistributionId, distributionId),
              eq(profitCapitalSweeps.ownerUserId, ownerUserId)
            )
          )
          .limit(1)
      )[0] ??
      (
        await tx
          .select()
          .from(profitCapitalSweeps)
          .where(
            and(
              eq(profitCapitalSweeps.idempotencyKey, idempotencyKey),
              eq(profitCapitalSweeps.ownerUserId, ownerUserId)
            )
          )
          .limit(1)
      )[0];
    if (existing) return existing;
    if (distribution.distributionAsset !== "stBTC")
      throw new Error(
        "A conta pessoal de lucros exige stBTC como ativo de destino."
      );
    if (distribution.status === "simulated_sent")
      throw new Error(
        "Este fechamento já foi finalizado e não pode gerar um novo sweep."
      );
    const destinationWalletAddress = settings?.personalProfitWalletAddress;
    const walletReady =
      Boolean(destinationWalletAddress) &&
      isValidStacksAddress(
        destinationWalletAddress ?? "",
        settings?.network ?? "testnet"
      );
    const calculation = calculateProfitStbtcSweep({
      distributableProfitBrl: Number(distribution.distributableProfitBrl),
    });
    const blockerReason = !walletReady
      ? "Carteira dedicada de lucros stBTC ausente ou inválida."
      : settings?.network !== "testnet"
        ? "A execução mainnet permanece bloqueada no sandbox."
        : null;
    const status =
      walletReady &&
      settings?.status === "ready" &&
      settings.network === "testnet"
        ? "pending_approval"
        : "blocked";
    const executableQuote = await sandboxProfitConversionQuoteProvider.quote({
      sweepId: distribution.id,
      amountBrl: calculation.sourceAmountBrl.toFixed(2),
      destinationAsset: "stBTC",
      slippageBps: calculation.slippageBps,
      idempotencyKey: `${idempotencyKey}:quote`,
    });
    await tx.insert(profitCapitalSweeps).values({
      ownerUserId,
      profitDistributionId: distribution.id,
      sourceAmountBrl: executableQuote.payload.amountBrl,
      referenceAssetBrl: executableQuote.payload.referenceAssetBrl,
      slippageBps: calculation.slippageBps,
      estimatedAssetAmount: executableQuote.payload.estimatedAssetAmount,
      minimumAssetAmount: executableQuote.payload.minimumAssetAmount,
      quoteProvider: sandboxProfitConversionQuoteProvider.provider,
      quoteExternalId: executableQuote.externalId,
      quoteStatus: "active",
      quoteExpiresAt: new Date(executableQuote.payload.expiresAt),
      approvalRequired: 2,
      destinationWalletAddress,
      network: settings?.network ?? "testnet",
      status,
      blockerReason,
      idempotencyKey,
    });
    return (
      await tx
        .select()
        .from(profitCapitalSweeps)
        .where(eq(profitCapitalSweeps.profitDistributionId, distributionId))
        .limit(1)
    )[0];
  });
}

export async function approveSandboxProfitCapitalSweep(
  ownerUserId: number,
  sweepId: number,
  approverUserId: number,
  comment: string | null,
  idempotencyKey: string
) {
  const db = await requireDb();
  const result = await db.transaction(async tx => {
    await tx.execute(
      sql`SELECT id FROM profit_capital_sweeps WHERE id = ${sweepId} FOR UPDATE`
    );
    const sweep = (
      await tx
        .select()
        .from(profitCapitalSweeps)
        .where(
          and(
            eq(profitCapitalSweeps.id, sweepId),
            eq(profitCapitalSweeps.ownerUserId, ownerUserId)
          )
        )
        .limit(1)
    )[0];
    if (!sweep) throw new Error("Sweep de lucro não encontrado.");
    if (sweep.status === "blocked")
      throw new Error(sweep.blockerReason || "Sweep bloqueado por segurança.");
    if (sweep.status === "simulated_sent") return sweep;
    if (sweep.quoteStatus !== "active")
      throw new Error("A cotação executável não está mais ativa.");
    if (!sweep.quoteExpiresAt || sweep.quoteExpiresAt.getTime() <= Date.now()) {
      await tx
        .update(profitCapitalSweeps)
        .set({
          quoteStatus: "expired",
          status: "blocked",
          blockerReason: "A cotação executável expirou antes da aprovação.",
        })
        .where(eq(profitCapitalSweeps.id, sweep.id));
      return (
        await tx
          .select()
          .from(profitCapitalSweeps)
          .where(eq(profitCapitalSweeps.id, sweep.id))
          .limit(1)
      )[0];
    }
    const existingApproval = (
      await tx
        .select()
        .from(profitSweepApprovals)
        .where(eq(profitSweepApprovals.idempotencyKey, idempotencyKey))
        .limit(1)
    )[0];
    if (existingApproval) {
      if (
        existingApproval.sweepId !== sweep.id ||
        existingApproval.approverUserId !== approverUserId
      )
        throw new Error("A chave idempotente já foi usada em outro contexto.");
      return sweep;
    }
    const approvals = await tx
      .select()
      .from(profitSweepApprovals)
      .where(eq(profitSweepApprovals.sweepId, sweep.id));
    if (approvals.length > 0 && approverUserId === sweep.ownerUserId)
      throw new Error(
        "A segunda aprovação precisa ser feita por outro administrador."
      );
    if (approvals.some(item => item.approverUserId === approverUserId))
      throw new Error("Este administrador já aprovou este sweep.");
    const approvalSequence =
      approvals.filter(item => item.decision === "approved").length + 1;
    await tx.insert(profitSweepApprovals).values({
      sweepId: sweep.id,
      approverUserId,
      approvalSequence,
      decision: "approved",
      comment: comment?.trim().slice(0, 500) || null,
      idempotencyKey,
    });
    if (approvalSequence < sweep.approvalRequired) return sweep;

    if (!sweep.quoteExternalId)
      throw new Error("O sweep não possui identificador de cotação.");
    if (sweep.quoteProvider !== "sandbox_quote")
      throw new Error("O executor institucional ainda não está configurado.");
    const execution = await sandboxProfitConversionQuoteProvider.execute({
      sweepId: sweep.id,
      quoteExternalId: sweep.quoteExternalId,
      amountBrl: sweep.sourceAmountBrl,
      estimatedAssetAmount: sweep.estimatedAssetAmount,
      minimumAssetAmount: sweep.minimumAssetAmount,
      idempotencyKey: `${sweep.idempotencyKey}:execute`,
    });
    const transactionId = execution.payload.transactionId;
    await tx
      .update(profitCapitalSweeps)
      .set({
        status: "simulated_sent",
        quoteStatus: "consumed",
        transactionId,
        approvedAt: new Date(),
      })
      .where(eq(profitCapitalSweeps.id, sweep.id));
    await tx
      .update(profitDistributions)
      .set({ status: "simulated_sent", transactionId, approvedAt: new Date() })
      .where(eq(profitDistributions.id, sweep.profitDistributionId));
    await tx.insert(ledgerEntries).values([
      {
        userId: ownerUserId,
        entryType: "profit_distribution",
        direction: "debit",
        account: sweep.sourceAccount,
        currency: "BRL",
        amount: sweep.sourceAmountBrl,
        idempotencyKey: `profit-sweep:${sweep.id}:brl`,
        metadata: JSON.stringify({
          sweepId: sweep.id,
          route: sweep.route,
          mode: "sandbox",
        }),
      },
      {
        userId: ownerUserId,
        entryType: "profit_distribution",
        direction: "credit",
        account: sweep.destinationAccount,
        currency: "stBTC",
        amount: sweep.estimatedAssetAmount,
        idempotencyKey: `profit-sweep:${sweep.id}:stbtc`,
        metadata: JSON.stringify({
          sweepId: sweep.id,
          wallet: sweep.destinationWalletAddress,
          minimumAssetAmount: sweep.minimumAssetAmount,
          route: sweep.route,
          transactionId,
          mode: "sandbox",
        }),
      },
    ]);
    return (
      await tx
        .select()
        .from(profitCapitalSweeps)
        .where(eq(profitCapitalSweeps.id, sweep.id))
        .limit(1)
    )[0];
  });
  if (result?.status === "simulated_sent") {
    await recordProviderEvent({
      provider: "sandbox_stacks",
      eventType: "profit.stbtc_sweep.simulated",
      externalId: result.transactionId ?? `sandbox-stbtc-profit-${result.id}`,
      idempotencyKey: `${result.idempotencyKey}:event`,
      payload: {
        sweepId: result.id,
        sourceAmountBrl: result.sourceAmountBrl,
        estimatedAssetAmount: result.estimatedAssetAmount,
        minimumAssetAmount: result.minimumAssetAmount,
        destinationWalletAddress: result.destinationWalletAddress,
        route: result.route,
        network: result.network,
        mode: "sandbox",
      },
    });
  }
  return result;
}

export async function listProfitCapitalSweeps(ownerUserId: number) {
  const db = await requireDb();
  return db
    .select()
    .from(profitCapitalSweeps)
    .where(eq(profitCapitalSweeps.ownerUserId, ownerUserId))
    .orderBy(desc(profitCapitalSweeps.createdAt));
}

export async function listProfitSweepApprovals(ownerUserId: number) {
  const db = await requireDb();
  const ownerSweeps = await db
    .select({ id: profitCapitalSweeps.id })
    .from(profitCapitalSweeps)
    .where(eq(profitCapitalSweeps.ownerUserId, ownerUserId));
  if (ownerSweeps.length === 0) return [];
  return db
    .select()
    .from(profitSweepApprovals)
    .where(
      inArray(
        profitSweepApprovals.sweepId,
        ownerSweeps.map(item => item.id)
      )
    )
    .orderBy(desc(profitSweepApprovals.createdAt));
}

export async function reconcileDailyTreasury(
  ownerUserId: number,
  dateKey: string
) {
  const db = await requireDb();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey))
    throw new Error("Data de reconciliação inválida.");

  return db.transaction(async tx => {
    const allLedger = await tx.select().from(ledgerEntries);
    const sweeps = await tx
      .select()
      .from(profitCapitalSweeps)
      .where(eq(profitCapitalSweeps.ownerUserId, ownerUserId));
    const ownerSweepIds = sweeps.map(item => item.id);
    const approvals = ownerSweepIds.length
      ? await tx
          .select()
          .from(profitSweepApprovals)
          .where(inArray(profitSweepApprovals.sweepId, ownerSweepIds))
      : [];
    const treasuryAccounts = new Set([
      "organization_fee_revenue",
      "organization_redemption_fee",
      "protocol_redemption_cost",
      "organization_distributable_profit",
      "owner_personal_profit_stbtc",
      "tax_reserve",
      "operational_reserve",
    ]);
    const ledger = allLedger.filter(
      entry =>
        treasuryAccounts.has(entry.account) &&
        entry.createdAt.toISOString().slice(0, 10) === dateKey
    );
    const dailySweeps = sweeps.filter(
      sweep => sweep.createdAt.toISOString().slice(0, 10) === dateKey
    );
    const currencySummary = ledger.reduce<
      Record<string, { debit: number; credit: number; net: number }>
    >((summary, entry) => {
      const row = summary[entry.currency] ?? { debit: 0, credit: 0, net: 0 };
      const amount = Number(entry.amount);
      if (entry.direction === "debit") row.debit += amount;
      else row.credit += amount;
      row.net = row.credit - row.debit;
      summary[entry.currency] = row;
      return summary;
    }, {});
    const exceptions: string[] = [];
    const pendingSweepCount = dailySweeps.filter(
      sweep => sweep.status === "pending_approval" || sweep.status === "blocked"
    ).length;
    const approvedSweepCount = dailySweeps.filter(
      sweep => sweep.status === "simulated_sent"
    ).length;
    for (const sweep of dailySweeps) {
      const sweepApprovals = approvals.filter(
        item => item.sweepId === sweep.id
      );
      if (
        sweep.status === "pending_approval" &&
        sweepApprovals.length < sweep.approvalRequired
      )
        exceptions.push(
          `Sweep #${sweep.id} aguardando ${sweep.approvalRequired - sweepApprovals.length} aprovação(ões).`
        );
      if (sweep.status === "simulated_sent") {
        const relatedLedger = allLedger.filter(entry =>
          entry.idempotencyKey.startsWith(`profit-sweep:${sweep.id}:`)
        );
        const debit = relatedLedger.find(
          entry =>
            entry.direction === "debit" &&
            entry.account === sweep.sourceAccount &&
            entry.currency === "BRL" &&
            Number(entry.amount) === Number(sweep.sourceAmountBrl)
        );
        const credit = relatedLedger.find(
          entry =>
            entry.direction === "credit" &&
            entry.account === sweep.destinationAccount &&
            entry.currency === "stBTC" &&
            Number(entry.amount) === Number(sweep.estimatedAssetAmount)
        );
        if (relatedLedger.length !== 2 || !debit || !credit)
          exceptions.push(
            `Sweep #${sweep.id} sem os dois lançamentos esperados no ledger.`
          );
      }
      if (
        sweep.quoteStatus === "active" &&
        sweep.quoteExpiresAt &&
        sweep.quoteExpiresAt.getTime() <= Date.now()
      )
        exceptions.push(`Sweep #${sweep.id} possui cotação ativa expirada.`);
    }
    const status: "balanced" | "attention" =
      exceptions.length === 0 ? "balanced" : "attention";
    const idempotencyKey = `daily-reconciliation:${ownerUserId}:${dateKey}`;
    const values = {
      ownerUserId,
      dateKey,
      status,
      totalLedgerEntries: ledger.length,
      pendingSweepCount,
      approvedSweepCount,
      currencySummary: JSON.stringify(currencySummary),
      exceptions: exceptions.length ? JSON.stringify(exceptions) : null,
      idempotencyKey,
      reconciledAt: new Date(),
    };
    await tx
      .insert(dailyReconciliations)
      .values(values)
      .onDuplicateKeyUpdate({
        set: {
          status,
          totalLedgerEntries: ledger.length,
          pendingSweepCount,
          approvedSweepCount,
          currencySummary: JSON.stringify(currencySummary),
          exceptions: exceptions.length ? JSON.stringify(exceptions) : null,
          reconciledAt: values.reconciledAt,
        },
      });
    return (
      await tx
        .select()
        .from(dailyReconciliations)
        .where(eq(dailyReconciliations.idempotencyKey, idempotencyKey))
        .limit(1)
    )[0];
  });
}

export async function listDailyReconciliations(ownerUserId: number) {
  const db = await requireDb();
  return db
    .select()
    .from(dailyReconciliations)
    .where(eq(dailyReconciliations.ownerUserId, ownerUserId))
    .orderBy(desc(dailyReconciliations.reconciledAt));
}

export async function listProfitDistributions(ownerUserId: number) {
  const db = await requireDb();
  return db
    .select()
    .from(profitDistributions)
    .where(eq(profitDistributions.ownerUserId, ownerUserId))
    .orderBy(desc(profitDistributions.createdAt));
}
