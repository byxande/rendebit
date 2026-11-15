CREATE TABLE `sandbox_sbtc_events` (
	`id` varchar(140) NOT NULL,
	`sagaId` varchar(36) NOT NULL,
	`type` varchar(100) NOT NULL,
	`payload` text NOT NULL,
	`createdAtMs` bigint NOT NULL,
	CONSTRAINT `sandbox_sbtc_events_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sandbox_sbtc_inbox` (
	`id` varchar(140) NOT NULL,
	`sagaId` varchar(36) NOT NULL,
	`paymentId` varchar(80) NOT NULL,
	`notificationId` varchar(100) NOT NULL,
	`payloadHash` varchar(64) NOT NULL,
	`receivedAtMs` bigint NOT NULL,
	CONSTRAINT `sandbox_sbtc_inbox_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sandbox_sbtc_outbox` (
	`id` varchar(100) NOT NULL,
	`sagaId` varchar(36) NOT NULL,
	`command` enum('verify_pix','buy_btc','submit_deposit','verify_mint') NOT NULL,
	`status` enum('ready','leased','done','dead') NOT NULL DEFAULT 'ready',
	`attempts` int NOT NULL DEFAULT 0,
	`availableAtMs` bigint NOT NULL,
	`leaseUntilMs` bigint,
	`leaseToken` varchar(36),
	`lastError` varchar(100),
	CONSTRAINT `sandbox_sbtc_outbox_id` PRIMARY KEY(`id`),
	CONSTRAINT `sandbox_sbtc_outbox_command` UNIQUE(`sagaId`,`command`)
);
--> statement-breakpoint
CREATE TABLE `sandbox_sbtc_sagas` (
	`id` varchar(36) NOT NULL,
	`ownerUserId` int NOT NULL,
	`idempotencyKey` varchar(100) NOT NULL,
	`mode` enum('sandbox') NOT NULL DEFAULT 'sandbox',
	`recipient` varchar(80) NOT NULL,
	`amountCents` varchar(20) NOT NULL,
	`paymentId` varchar(80) NOT NULL,
	`state` enum('pix_pending','pix_confirmed','btc_liquidity_simulated','sbtc_deposit_pending','sbtc_mint_confirmed','needs_reconciliation') NOT NULL DEFAULT 'pix_pending',
	`version` int NOT NULL DEFAULT 0,
	`btcSats` varchar(30),
	`depositId` varchar(100),
	`sbtcSats` varchar(30),
	`mintTxId` varchar(100),
	`lastError` varchar(100),
	`createdAtMs` bigint NOT NULL,
	`updatedAtMs` bigint NOT NULL,
	CONSTRAINT `sandbox_sbtc_sagas_id` PRIMARY KEY(`id`),
	CONSTRAINT `sandbox_sbtc_sagas_paymentId_unique` UNIQUE(`paymentId`),
	CONSTRAINT `sandbox_sbtc_owner_intent` UNIQUE(`ownerUserId`,`idempotencyKey`)
);
--> statement-breakpoint
ALTER TABLE `sandbox_sbtc_events` ADD CONSTRAINT `sandbox_sbtc_events_sagaId_sandbox_sbtc_sagas_id_fk` FOREIGN KEY (`sagaId`) REFERENCES `sandbox_sbtc_sagas`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sandbox_sbtc_inbox` ADD CONSTRAINT `sandbox_sbtc_inbox_sagaId_sandbox_sbtc_sagas_id_fk` FOREIGN KEY (`sagaId`) REFERENCES `sandbox_sbtc_sagas`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sandbox_sbtc_outbox` ADD CONSTRAINT `sandbox_sbtc_outbox_sagaId_sandbox_sbtc_sagas_id_fk` FOREIGN KEY (`sagaId`) REFERENCES `sandbox_sbtc_sagas`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `sandbox_sbtc_events_saga` ON `sandbox_sbtc_events` (`sagaId`,`createdAtMs`);--> statement-breakpoint
CREATE INDEX `sandbox_sbtc_inbox_saga` ON `sandbox_sbtc_inbox` (`sagaId`);--> statement-breakpoint
CREATE INDEX `sandbox_sbtc_outbox_due` ON `sandbox_sbtc_outbox` (`sagaId`,`status`,`availableAtMs`);