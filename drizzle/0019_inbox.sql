CREATE TABLE `inbox_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`via` text NOT NULL,
	`self` integer NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`url` text NOT NULL,
	`list_ids` text NOT NULL,
	`muted` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `inbox_entries_user_id_id_idx` ON `inbox_entries` (`user_id`,`id`);--> statement-breakpoint
CREATE INDEX `inbox_entries_created_at_idx` ON `inbox_entries` (`created_at`);--> statement-breakpoint
CREATE TABLE `inbox_reads` (
	`user_id` text PRIMARY KEY NOT NULL,
	`last_read_id` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
