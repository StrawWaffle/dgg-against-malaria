CREATE TABLE `campaigns` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`fundraiser_id` integer NOT NULL,
	`cutoff_day` text NOT NULL,
	`end_day` text,
	`state` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`fundraiser_id`) REFERENCES `fundraisers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `campaigns_slug_unique` ON `campaigns` (`slug`);--> statement-breakpoint
CREATE TABLE `donations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`fundraiser_id` integer NOT NULL,
	`amf_id` text NOT NULL,
	`seq` integer NOT NULL,
	`day` text NOT NULL,
	`sponsor` text NOT NULL,
	`location` text NOT NULL,
	`country` text NOT NULL,
	`place` text NOT NULL,
	`amount` text NOT NULL,
	`usd_cents` integer NOT NULL,
	`gift_aid_cents` integer NOT NULL,
	`message` text NOT NULL,
	`distribution` text NOT NULL,
	`nets` integer NOT NULL,
	`people` integer NOT NULL,
	`auto_team` text,
	`first_seen` integer,
	`last_seen` integer,
	FOREIGN KEY (`fundraiser_id`) REFERENCES `fundraisers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `donations_amf_row` ON `donations` (`fundraiser_id`,`amf_id`,`seq`);--> statement-breakpoint
CREATE INDEX `donations_day` ON `donations` (`fundraiser_id`,`day`);--> statement-breakpoint
CREATE TABLE `draws` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`campaign_id` integer NOT NULL,
	`donation_id` integer NOT NULL,
	`at` integer NOT NULL,
	`by_name` text NOT NULL,
	`pool_count` integer,
	`pool_cents` integer,
	`number` integer,
	`outcome` text NOT NULL,
	`reason` text,
	`resolved_at` integer,
	`resolved_by` text,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`donation_id`) REFERENCES `donations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `draws_campaign` ON `draws` (`campaign_id`,`at`);--> statement-breakpoint
CREATE TABLE `entries` (
	`campaign_id` integer NOT NULL,
	`donation_id` integer NOT NULL,
	`status` text DEFAULT 'pool' NOT NULL,
	`team` text,
	`updated_at` integer NOT NULL,
	`updated_by` text NOT NULL,
	PRIMARY KEY(`campaign_id`, `donation_id`),
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`donation_id`) REFERENCES `donations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `fundraisers` (
	`id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`url` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `page_totals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`fundraiser_id` integer NOT NULL,
	`fetched_at` integer NOT NULL,
	`subtotal_cents` integer NOT NULL,
	`gift_aid_cents` integer NOT NULL,
	`nets` integer NOT NULL,
	`sponsor_count` integer NOT NULL,
	FOREIGN KEY (`fundraiser_id`) REFERENCES `fundraisers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `scrape_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`fundraiser_id` integer NOT NULL,
	`kind` text NOT NULL,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`pages` integer DEFAULT 0 NOT NULL,
	`added` integer DEFAULT 0 NOT NULL,
	`changed` integer DEFAULT 0 NOT NULL,
	`skipped` integer DEFAULT 0 NOT NULL,
	`error` text
);
