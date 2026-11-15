import {
  bigint,
  index,
  int,
  mysqlEnum,
  mysqlTable,
  text,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { sagaCommands, sagaStates } from "../server/services/sbtcSaga/model";

// Tabelas isoladas do ledger real/legado. Todos os valores desta saga são simulados.
export const sandboxSbtcSagas = mysqlTable(
  "sandbox_sbtc_sagas",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    ownerUserId: int("ownerUserId").notNull(),
    idempotencyKey: varchar("idempotencyKey", { length: 100 }).notNull(),
    mode: mysqlEnum("mode", ["sandbox"]).notNull().default("sandbox"),
    recipient: varchar("recipient", { length: 80 }).notNull(),
    amountCents: varchar("amountCents", { length: 20 }).notNull(),
    paymentId: varchar("paymentId", { length: 80 }).notNull().unique(),
    state: mysqlEnum("state", sagaStates).notNull().default("pix_pending"),
    version: int("version").notNull().default(0),
    btcSats: varchar("btcSats", { length: 30 }),
    depositId: varchar("depositId", { length: 100 }),
    sbtcSats: varchar("sbtcSats", { length: 30 }),
    mintTxId: varchar("mintTxId", { length: 100 }),
    lastError: varchar("lastError", { length: 100 }),
    createdAtMs: bigint("createdAtMs", { mode: "number" }).notNull(),
    updatedAtMs: bigint("updatedAtMs", { mode: "number" }).notNull(),
  },
  t => ({
    intent: uniqueIndex("sandbox_sbtc_owner_intent").on(
      t.ownerUserId,
      t.idempotencyKey
    ),
  })
);

export const sandboxSbtcInbox = mysqlTable(
  "sandbox_sbtc_inbox",
  {
    id: varchar("id", { length: 140 }).primaryKey(),
    sagaId: varchar("sagaId", { length: 36 })
      .notNull()
      .references(() => sandboxSbtcSagas.id),
    paymentId: varchar("paymentId", { length: 80 }).notNull(),
    notificationId: varchar("notificationId", { length: 100 }).notNull(),
    payloadHash: varchar("payloadHash", { length: 64 }).notNull(),
    receivedAtMs: bigint("receivedAtMs", { mode: "number" }).notNull(),
  },
  t => ({ saga: index("sandbox_sbtc_inbox_saga").on(t.sagaId) })
);

export const sandboxSbtcOutbox = mysqlTable(
  "sandbox_sbtc_outbox",
  {
    id: varchar("id", { length: 100 }).primaryKey(),
    sagaId: varchar("sagaId", { length: 36 })
      .notNull()
      .references(() => sandboxSbtcSagas.id),
    command: mysqlEnum("command", sagaCommands).notNull(),
    status: mysqlEnum("status", ["ready", "leased", "done", "dead"])
      .notNull()
      .default("ready"),
    attempts: int("attempts").notNull().default(0),
    availableAtMs: bigint("availableAtMs", { mode: "number" }).notNull(),
    leaseUntilMs: bigint("leaseUntilMs", { mode: "number" }),
    leaseToken: varchar("leaseToken", { length: 36 }),
    lastError: varchar("lastError", { length: 100 }),
  },
  t => ({
    due: index("sandbox_sbtc_outbox_due").on(
      t.sagaId,
      t.status,
      t.availableAtMs
    ),
    commandUnique: uniqueIndex("sandbox_sbtc_outbox_command").on(
      t.sagaId,
      t.command
    ),
  })
);

export const sandboxSbtcEvents = mysqlTable(
  "sandbox_sbtc_events",
  {
    id: varchar("id", { length: 140 }).primaryKey(),
    sagaId: varchar("sagaId", { length: 36 })
      .notNull()
      .references(() => sandboxSbtcSagas.id),
    type: varchar("type", { length: 100 }).notNull(),
    payload: text("payload").notNull(),
    createdAtMs: bigint("createdAtMs", { mode: "number" }).notNull(),
  },
  t => ({ saga: index("sandbox_sbtc_events_saga").on(t.sagaId, t.createdAtMs) })
);
