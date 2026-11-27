import {
  boolean,
  decimal,
  int,
  mysqlEnum,
  mysqlTable,
  index,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export const authEvents = mysqlTable("auth_events", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId")
    .notNull()
    .references(() => users.id),
  provider: mysqlEnum("provider", ["google", "apple", "github"]).notNull(),
  eventType: mysqlEnum("eventType", ["sign_in", "sign_out"]).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const customerProfiles = mysqlTable("customer_profiles", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId")
    .notNull()
    .unique()
    .references(() => users.id),
  legalName: varchar("legalName", { length: 180 }).notNull(),
  cpfMasked: varchar("cpfMasked", { length: 20 }).notNull(),
  country: varchar("country", { length: 2 }).default("BR").notNull(),
  pixBank: varchar("pixBank", { length: 120 }),
  pixAccountMasked: varchar("pixAccountMasked", { length: 80 }),
  pixOwnershipConfirmed: boolean("pixOwnershipConfirmed")
    .default(false)
    .notNull(),
  verificationStatus: mysqlEnum("verificationStatus", [
    "pending",
    "verified",
    "rejected",
  ])
    .default("pending")
    .notNull(),
  providerReference: varchar("providerReference", { length: 120 }),
  verifiedAt: timestamp("verifiedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const customerWallets = mysqlTable(
  "customer_wallets",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    network: mysqlEnum("network", ["testnet", "mainnet"])
      .default("testnet")
      .notNull(),
    address: varchar("address", { length: 80 }).notNull(),
    label: varchar("label", { length: 100 }),
    isPrimary: boolean("isPrimary").default(true).notNull(),
    status: mysqlEnum("status", ["active", "revoked"])
      .default("active")
      .notNull(),
    verifiedAt: timestamp("verifiedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    userNetworkAddressUnique: uniqueIndex(
      "customer_wallet_user_network_address_unique"
    ).on(table.userId, table.network, table.address),
  })
);

export const pixDeposits = mysqlTable("pix_deposits", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId")
    .notNull()
    .references(() => users.id),
  amountBrl: decimal("amountBrl", { precision: 18, scale: 2 }).notNull(),
  status: mysqlEnum("status", [
    "created",
    "awaiting_payment",
    "paid",
    "expired",
    "cancelled",
    "manual_review",
  ])
    .default("created")
    .notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 120 }).notNull().unique(),
  providerReference: varchar("providerReference", { length: 140 }),
  endToEndId: varchar("endToEndId", { length: 140 }),
  qrCodeText: text("qrCodeText"),
  pixCopyPaste: text("pixCopyPaste"),
  expiresAt: timestamp("expiresAt").notNull(),
  paidAt: timestamp("paidAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const purchaseQuotes = mysqlTable("purchase_quotes", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId")
    .notNull()
    .references(() => users.id),
  amountBrl: decimal("amountBrl", { precision: 18, scale: 2 }).notNull(),
  referenceBtcBrl: decimal("referenceBtcBrl", {
    precision: 18,
    scale: 2,
  }).notNull(),
  executionBtcBrl: decimal("executionBtcBrl", {
    precision: 18,
    scale: 2,
  }).notNull(),
  spreadBps: int("spreadBps").default(65).notNull(),
  serviceFeeBrl: decimal("serviceFeeBrl", {
    precision: 18,
    scale: 2,
  }).notNull(),
  btcAmount: decimal("btcAmount", { precision: 30, scale: 8 }).notNull(),
  status: mysqlEnum("status", ["active", "expired", "confirmed", "cancelled"])
    .default("active")
    .notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 120 }).notNull().unique(),
  expiresAt: timestamp("expiresAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const purchases = mysqlTable("purchases", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId")
    .notNull()
    .references(() => users.id),
  quoteId: int("quoteId")
    .notNull()
    .unique()
    .references(() => purchaseQuotes.id),
  externalReference: varchar("externalReference", { length: 120 })
    .notNull()
    .unique(),
  paymentMethod: mysqlEnum("paymentMethod", ["pix", "credit_card"])
    .default("pix")
    .notNull(),
  paymentProvider: mysqlEnum("paymentProvider", ["sandbox", "mercado_pago"])
    .default("sandbox")
    .notNull(),
  paymentReference: varchar("paymentReference", { length: 140 }),
  paymentStatus: mysqlEnum("paymentStatus", [
    "pending",
    "approved",
    "rejected",
    "refunded",
  ])
    .default("pending")
    .notNull(),
  checkoutUrl: text("checkoutUrl"),
  amountBrl: decimal("amountBrl", { precision: 18, scale: 2 }).notNull(),
  serviceFeeBrl: decimal("serviceFeeBrl", {
    precision: 18,
    scale: 2,
  }).notNull(),
  btcAmount: decimal("btcAmount", { precision: 30, scale: 8 }).notNull(),
  executionBtcBrl: decimal("executionBtcBrl", {
    precision: 18,
    scale: 2,
  }).notNull(),
  status: mysqlEnum("status", [
    "awaiting_payment",
    "processing",
    "settled",
    "failed",
    "refunded",
  ])
    .default("awaiting_payment")
    .notNull(),
  yieldStatus: mysqlEnum("yieldStatus", [
    "pending",
    "active",
    "paused",
    "exited",
  ])
    .default("pending")
    .notNull(),
  confirmedAt: timestamp("confirmedAt").defaultNow().notNull(),
  settledAt: timestamp("settledAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const btcLiquiditySettlements = mysqlTable("btc_liquidity_settlements", {
  id: int("id").autoincrement().primaryKey(),
  purchaseId: int("purchaseId")
    .notNull()
    .unique()
    .references(() => purchases.id),
  userId: int("userId")
    .notNull()
    .references(() => users.id),
  customerWalletId: int("customerWalletId").references(
    () => customerWallets.id
  ),
  provider: mysqlEnum("provider", ["sandbox_binance", "binance"])
    .default("sandbox_binance")
    .notNull(),
  mode: mysqlEnum("mode", ["sandbox", "test", "production"])
    .default("sandbox")
    .notNull(),
  network: mysqlEnum("network", ["testnet", "mainnet"])
    .default("testnet")
    .notNull(),
  status: mysqlEnum("status", [
    "pending_liquidity",
    "liquidity_settled",
    "stacks_pending",
    "stacks_submitted",
    "confirmed",
    "blocked",
    "failed",
  ])
    .default("pending_liquidity")
    .notNull(),
  amountBrl: decimal("amountBrl", { precision: 18, scale: 2 }).notNull(),
  btcAmount: decimal("btcAmount", { precision: 30, scale: 8 }).notNull(),
  executionBtcBrl: decimal("executionBtcBrl", {
    precision: 18,
    scale: 2,
  }).notNull(),
  externalOrderId: varchar("externalOrderId", { length: 140 }),
  stacksTxId: varchar("stacksTxId", { length: 140 }),
  blockerReason: text("blockerReason"),
  failureReason: text("failureReason"),
  idempotencyKey: varchar("idempotencyKey", { length: 180 }).notNull().unique(),
  liquiditySettledAt: timestamp("liquiditySettledAt"),
  stacksSubmittedAt: timestamp("stacksSubmittedAt"),
  confirmedAt: timestamp("confirmedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const redemptionQuotes = mysqlTable("redemption_quotes", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId")
    .notNull()
    .references(() => users.id),
  btcAmount: decimal("btcAmount", { precision: 30, scale: 8 }).notNull(),
  referenceBtcBrl: decimal("referenceBtcBrl", {
    precision: 18,
    scale: 2,
  }).notNull(),
  grossBrl: decimal("grossBrl", { precision: 18, scale: 2 }).notNull(),
  protocolFeeBps: int("protocolFeeBps").default(15).notNull(),
  protocolFeeBrl: decimal("protocolFeeBrl", {
    precision: 18,
    scale: 2,
  }).notNull(),
  conversionPixFeeBps: int("conversionPixFeeBps").default(45).notNull(),
  conversionPixFeeBrl: decimal("conversionPixFeeBrl", {
    precision: 18,
    scale: 2,
  }).notNull(),
  netBrl: decimal("netBrl", { precision: 18, scale: 2 }).notNull(),
  status: mysqlEnum("status", ["active", "expired", "confirmed", "cancelled"])
    .default("active")
    .notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 120 }).notNull().unique(),
  expiresAt: timestamp("expiresAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const redemptions = mysqlTable("redemptions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId")
    .notNull()
    .references(() => users.id),
  quoteId: int("quoteId")
    .notNull()
    .unique()
    .references(() => redemptionQuotes.id),
  externalReference: varchar("externalReference", { length: 120 })
    .notNull()
    .unique(),
  btcAmount: decimal("btcAmount", { precision: 30, scale: 8 }).notNull(),
  grossBrl: decimal("grossBrl", { precision: 18, scale: 2 }).notNull(),
  protocolFeeBrl: decimal("protocolFeeBrl", {
    precision: 18,
    scale: 2,
  }).notNull(),
  conversionPixFeeBrl: decimal("conversionPixFeeBrl", {
    precision: 18,
    scale: 2,
  }).notNull(),
  netBrl: decimal("netBrl", { precision: 18, scale: 2 }).notNull(),
  pixDestinationMasked: varchar("pixDestinationMasked", {
    length: 120,
  }).notNull(),
  earlyExitAccepted: boolean("earlyExitAccepted").default(false).notNull(),
  earlyExitPrincipalBtc: decimal("earlyExitPrincipalBtc", {
    precision: 30,
    scale: 8,
  }).default("0").notNull(),
  yieldForfeitedBtc: decimal("yieldForfeitedBtc", {
    precision: 30,
    scale: 8,
  }).default("0").notNull(),
  status: mysqlEnum("status", [
    "processing",
    "settled",
    "failed",
    "manual_review",
    "cancelled",
  ])
    .default("processing")
    .notNull(),
  stage: mysqlEnum("stage", [
    "reserved",
    "protocol_exit",
    "conversion",
    "pix",
    "completed",
  ])
    .default("reserved")
    .notNull(),
  protocolExitReference: varchar("protocolExitReference", { length: 140 }),
  conversionReference: varchar("conversionReference", { length: 140 }),
  pixEndToEndId: varchar("pixEndToEndId", { length: 140 }),
  failureReason: text("failureReason"),
  requestedAt: timestamp("requestedAt").defaultNow().notNull(),
  settledAt: timestamp("settledAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const redemptionPositionAllocations = mysqlTable(
  "redemption_position_allocations",
  {
    id: int("id").autoincrement().primaryKey(),
    redemptionId: int("redemptionId")
      .notNull()
      .references(() => redemptions.id),
    purchaseId: int("purchaseId")
      .notNull()
      .references(() => purchases.id),
    principalBtcAmount: decimal("principalBtcAmount", {
      precision: 30,
      scale: 8,
    }).default("0").notNull(),
    yieldBtcAmount: decimal("yieldBtcAmount", {
      precision: 30,
      scale: 8,
    }).default("0").notNull(),
    forfeitedYieldBtcAmount: decimal("forfeitedYieldBtcAmount", {
      precision: 30,
      scale: 8,
    }).default("0").notNull(),
    earlyExit: boolean("earlyExit").default(false).notNull(),
    maturityAt: timestamp("maturityAt"),
    idempotencyKey: varchar("idempotencyKey", { length: 180 })
      .notNull()
      .unique(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    redemptionPurchaseUnique: uniqueIndex(
      "redemption_position_allocation_unique"
    ).on(table.redemptionId, table.purchaseId),
    purchaseIndex: index("redemption_position_allocation_purchase_idx").on(
      table.purchaseId
    ),
  })
);

export const ledgerEntries = mysqlTable("ledger_entries", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").references(() => users.id),
  purchaseId: int("purchaseId").references(() => purchases.id),
  redemptionId: int("redemptionId").references(() => redemptions.id),
  pixDepositId: int("pixDepositId").references(() => pixDeposits.id),
  entryType: mysqlEnum("entryType", [
    "pix_deposit",
    "customer_cash_in",
    "buy_btc",
    "fee_revenue",
    "customer_position",
    "yield_accrual",
    "yield_exit",
    "sell_btc",
    "pix_out",
    "provider_cost",
    "tax_reserve",
    "operational_reserve",
    "profit_distribution",
  ]).notNull(),
  direction: mysqlEnum("direction", ["debit", "credit"]).notNull(),
  account: varchar("account", { length: 100 }).notNull(),
  currency: mysqlEnum("currency", [
    "BRL",
    "BTC",
    "STX",
    "sBTC",
    "stBTC",
  ]).notNull(),
  amount: decimal("amount", { precision: 30, scale: 8 }).notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 160 }).notNull().unique(),
  metadata: text("metadata"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const providerEvents = mysqlTable("provider_events", {
  id: int("id").autoincrement().primaryKey(),
  provider: mysqlEnum("provider", [
    "sandbox_kyc",
    "sandbox_pix",
    "sandbox_payments",
    "sandbox_binance",
    "binance",
    "mercado_pago",
    "sandbox_custody",
    "sandbox_stacks",
    "stacks_testnet",
  ]).notNull(),
  eventType: varchar("eventType", { length: 100 }).notNull(),
  externalId: varchar("externalId", { length: 140 }).notNull(),
  status: mysqlEnum("status", ["received", "processed", "ignored", "failed"])
    .default("received")
    .notNull(),
  signatureVerified: boolean("signatureVerified").default(false).notNull(),
  payload: text("payload").notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 180 }).notNull().unique(),
  processedAt: timestamp("processedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const treasurySettings = mysqlTable("treasury_settings", {
  id: int("id").autoincrement().primaryKey(),
  ownerUserId: int("ownerUserId")
    .notNull()
    .unique()
    .references(() => users.id),
  organizationName: varchar("organizationName", { length: 160 })
    .default("Organização RendeBit")
    .notNull(),
  stacksWalletAddress: varchar("stacksWalletAddress", { length: 80 }),
  personalProfitWalletAddress: varchar("personalProfitWalletAddress", {
    length: 80,
  }),
  conversionPartner: varchar("conversionPartner", { length: 120 })
    .default("not_selected")
    .notNull(),
  conversionPartnerStatus: mysqlEnum("conversionPartnerStatus", [
    "not_selected",
    "due_diligence",
    "contracted",
    "active",
  ])
    .default("not_selected")
    .notNull(),
  dailyReconciliationTaskUid: varchar("dailyReconciliationTaskUid", {
    length: 65,
  }),
  distributionAsset: mysqlEnum("distributionAsset", ["STX", "sBTC", "stBTC"])
    .default("sBTC")
    .notNull(),
  distributionShareBps: int("distributionShareBps").default(10000).notNull(),
  taxReserveBps: int("taxReserveBps").default(1500).notNull(),
  operationalReserveBps: int("operationalReserveBps").default(1000).notNull(),
  cadence: mysqlEnum("cadence", ["daily", "weekly", "monthly"])
    .default("monthly")
    .notNull(),
  approvalMode: mysqlEnum("approvalMode", ["manual", "multisig", "automatic"])
    .default("manual")
    .notNull(),
  network: mysqlEnum("network", ["testnet", "mainnet"])
    .default("testnet")
    .notNull(),
  status: mysqlEnum("status", ["draft", "ready", "paused"])
    .default("draft")
    .notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const profitDistributions = mysqlTable(
  "profit_distributions",
  {
    id: int("id").autoincrement().primaryKey(),
    ownerUserId: int("ownerUserId")
      .notNull()
      .references(() => users.id),
    periodKey: varchar("periodKey", { length: 20 }).notNull(),
    grossRevenueBrl: decimal("grossRevenueBrl", {
      precision: 18,
      scale: 2,
    }).notNull(),
    providerCostsBrl: decimal("providerCostsBrl", {
      precision: 18,
      scale: 2,
    }).notNull(),
    taxReserveBrl: decimal("taxReserveBrl", {
      precision: 18,
      scale: 2,
    }).notNull(),
    operationalReserveBrl: decimal("operationalReserveBrl", {
      precision: 18,
      scale: 2,
    }).notNull(),
    distributableProfitBrl: decimal("distributableProfitBrl", {
      precision: 18,
      scale: 2,
    }).notNull(),
    distributionAsset: mysqlEnum("distributionAsset", [
      "STX",
      "sBTC",
      "stBTC",
    ]).notNull(),
    estimatedAssetAmount: decimal("estimatedAssetAmount", {
      precision: 30,
      scale: 8,
    }).notNull(),
    stacksWalletAddress: varchar("stacksWalletAddress", { length: 80 }),
    status: mysqlEnum("status", [
      "blocked",
      "pending_approval",
      "simulated_sent",
      "cancelled",
    ])
      .default("blocked")
      .notNull(),
    transactionId: varchar("transactionId", { length: 100 }),
    idempotencyKey: varchar("idempotencyKey", { length: 160 })
      .notNull()
      .unique(),
    approvedAt: timestamp("approvedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    organizationPeriodUnique: uniqueIndex(
      "profit_distribution_owner_period_unique"
    ).on(table.ownerUserId, table.periodKey),
  })
);

export const profitCapitalSweeps = mysqlTable("profit_capital_sweeps", {
  id: int("id").autoincrement().primaryKey(),
  ownerUserId: int("ownerUserId")
    .notNull()
    .references(() => users.id),
  profitDistributionId: int("profitDistributionId")
    .notNull()
    .unique()
    .references(() => profitDistributions.id),
  sourceAccount: varchar("sourceAccount", { length: 100 })
    .default("organization_distributable_profit_brl")
    .notNull(),
  destinationAccount: varchar("destinationAccount", { length: 100 })
    .default("owner_personal_profit_stbtc")
    .notNull(),
  sourceCurrency: mysqlEnum("sourceCurrency", ["BRL"]).default("BRL").notNull(),
  destinationAsset: mysqlEnum("destinationAsset", ["stBTC"])
    .default("stBTC")
    .notNull(),
  sourceAmountBrl: decimal("sourceAmountBrl", {
    precision: 18,
    scale: 2,
  }).notNull(),
  referenceAssetBrl: decimal("referenceAssetBrl", {
    precision: 18,
    scale: 2,
  }).notNull(),
  slippageBps: int("slippageBps").default(50).notNull(),
  estimatedAssetAmount: decimal("estimatedAssetAmount", {
    precision: 30,
    scale: 8,
  }).notNull(),
  minimumAssetAmount: decimal("minimumAssetAmount", {
    precision: 30,
    scale: 8,
  }).notNull(),
  quoteProvider: varchar("quoteProvider", { length: 60 })
    .default("sandbox_quote")
    .notNull(),
  quoteExternalId: varchar("quoteExternalId", { length: 140 }),
  quoteStatus: mysqlEnum("quoteStatus", [
    "active",
    "expired",
    "consumed",
    "rejected",
  ])
    .default("active")
    .notNull(),
  quoteExpiresAt: timestamp("quoteExpiresAt"),
  approvalRequired: int("approvalRequired").default(2).notNull(),
  destinationWalletAddress: varchar("destinationWalletAddress", { length: 80 }),
  network: mysqlEnum("network", ["testnet", "mainnet"])
    .default("testnet")
    .notNull(),
  route: varchar("route", { length: 80 })
    .default("BRL>BTC>sBTC>stBTC")
    .notNull(),
  status: mysqlEnum("status", [
    "blocked",
    "pending_approval",
    "simulated_sent",
    "cancelled",
  ])
    .default("blocked")
    .notNull(),
  blockerReason: text("blockerReason"),
  transactionId: varchar("transactionId", { length: 100 }),
  idempotencyKey: varchar("idempotencyKey", { length: 160 }).notNull().unique(),
  approvedAt: timestamp("approvedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const profitSweepApprovals = mysqlTable(
  "profit_sweep_approvals",
  {
    id: int("id").autoincrement().primaryKey(),
    sweepId: int("sweepId")
      .notNull()
      .references(() => profitCapitalSweeps.id),
    approverUserId: int("approverUserId")
      .notNull()
      .references(() => users.id),
    approvalSequence: int("approvalSequence").notNull(),
    decision: mysqlEnum("decision", ["approved", "rejected"])
      .default("approved")
      .notNull(),
    comment: text("comment"),
    idempotencyKey: varchar("idempotencyKey", { length: 180 })
      .notNull()
      .unique(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    sweepApproverUnique: uniqueIndex("profit_sweep_approver_unique").on(
      table.sweepId,
      table.approverUserId
    ),
  })
);

export const dailyReconciliations = mysqlTable(
  "daily_reconciliations",
  {
    id: int("id").autoincrement().primaryKey(),
    ownerUserId: int("ownerUserId")
      .notNull()
      .references(() => users.id),
    dateKey: varchar("dateKey", { length: 10 }).notNull(),
    status: mysqlEnum("status", ["balanced", "attention", "failed"])
      .default("attention")
      .notNull(),
    totalLedgerEntries: int("totalLedgerEntries").default(0).notNull(),
    pendingSweepCount: int("pendingSweepCount").default(0).notNull(),
    approvedSweepCount: int("approvedSweepCount").default(0).notNull(),
    currencySummary: text("currencySummary").notNull(),
    exceptions: text("exceptions"),
    idempotencyKey: varchar("idempotencyKey", { length: 180 })
      .notNull()
      .unique(),
    reconciledAt: timestamp("reconciledAt").defaultNow().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    ownerDateUnique: uniqueIndex("daily_reconciliation_owner_date_unique").on(
      table.ownerUserId,
      table.dateKey
    ),
  })
);

export const xverseActions = mysqlTable("xverse_actions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId")
    .notNull()
    .references(() => users.id),
  customerWalletId: int("customerWalletId").references(
    () => customerWallets.id
  ),
  actionType: mysqlEnum("actionType", [
    "wallet_connection",
    "withdrawal",
    "swap",
    "yield",
  ]).notNull(),
  network: mysqlEnum("network", ["testnet", "mainnet"])
    .default("testnet")
    .notNull(),
  walletAddress: varchar("walletAddress", { length: 80 }).notNull(),
  status: mysqlEnum("status", [
    "connected",
    "intent_created",
    "signed",
    "submitted",
    "confirmed",
    "rejected",
    "blocked",
  ])
    .default("connected")
    .notNull(),
  unsignedTransaction: text("unsignedTransaction"),
  signedTransaction: text("signedTransaction"),
  transactionId: varchar("transactionId", { length: 140 }),
  providerReference: varchar("providerReference", { length: 180 }),
  failureReason: text("failureReason"),
  metadata: text("metadata"),
  idempotencyKey: varchar("idempotencyKey", { length: 180 }).notNull().unique(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const appNotifications = mysqlTable(
  "app_notifications",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    kind: mysqlEnum("kind", [
      "confirmation_required",
      "info",
      "success",
      "warning",
    ])
      .default("info")
      .notNull(),
    title: varchar("title", { length: 180 }).notNull(),
    body: text("body").notNull(),
    actionLabel: varchar("actionLabel", { length: 80 }),
    actionView: varchar("actionView", { length: 40 }),
    relatedXverseActionId: int("relatedXverseActionId").references(
      () => xverseActions.id
    ),
    dedupeKey: varchar("dedupeKey", { length: 180 }).notNull().unique(),
    readAt: timestamp("readAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    userReadCreatedIndex: index("app_notifications_user_read_created").on(
      table.userId,
      table.readAt,
      table.createdAt
    ),
  })
);

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type CustomerWallet = typeof customerWallets.$inferSelect;
export type BtcLiquiditySettlement =
  typeof btcLiquiditySettlements.$inferSelect;
export type PixDeposit = typeof pixDeposits.$inferSelect;
export type PurchaseQuote = typeof purchaseQuotes.$inferSelect;
export type Purchase = typeof purchases.$inferSelect;
export type RedemptionQuote = typeof redemptionQuotes.$inferSelect;
export type Redemption = typeof redemptions.$inferSelect;
export type TreasurySettings = typeof treasurySettings.$inferSelect;
export type ProfitDistribution = typeof profitDistributions.$inferSelect;
export type ProfitCapitalSweep = typeof profitCapitalSweeps.$inferSelect;
export type ProfitSweepApproval = typeof profitSweepApprovals.$inferSelect;
export type DailyReconciliation = typeof dailyReconciliations.$inferSelect;
export type XverseAction = typeof xverseActions.$inferSelect;
export type AppNotification = typeof appNotifications.$inferSelect;

export {
  sandboxSbtcSagas,
  sandboxSbtcInbox,
  sandboxSbtcOutbox,
  sandboxSbtcEvents,
} from "./sbtcSaga";
