CREATE TABLE `redemption_position_allocations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`redemptionId` int NOT NULL,
	`purchaseId` int NOT NULL,
	`principalBtcAmount` decimal(30,8) NOT NULL DEFAULT '0',
	`yieldBtcAmount` decimal(30,8) NOT NULL DEFAULT '0',
	`forfeitedYieldBtcAmount` decimal(30,8) NOT NULL DEFAULT '0',
	`earlyExit` boolean NOT NULL DEFAULT false,
	`maturityAt` timestamp,
	`idempotencyKey` varchar(180) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `redemption_position_allocations_id` PRIMARY KEY(`id`),
	CONSTRAINT `redemption_position_allocations_idempotencyKey_unique` UNIQUE(`idempotencyKey`),
	CONSTRAINT `redemption_position_allocation_unique` UNIQUE(`redemptionId`,`purchaseId`)
);
--> statement-breakpoint
ALTER TABLE `redemptions` ADD `earlyExitAccepted` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `redemptions` ADD `earlyExitPrincipalBtc` decimal(30,8) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE `redemptions` ADD `yieldForfeitedBtc` decimal(30,8) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE `redemption_position_allocations` ADD CONSTRAINT `redemption_position_allocations_redemptionId_redemptions_id_fk` FOREIGN KEY (`redemptionId`) REFERENCES `redemptions`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `redemption_position_allocations` ADD CONSTRAINT `redemption_position_allocations_purchaseId_purchases_id_fk` FOREIGN KEY (`purchaseId`) REFERENCES `purchases`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `redemption_position_allocation_purchase_idx` ON `redemption_position_allocations` (`purchaseId`);