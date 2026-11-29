CREATE TABLE `mcp_outputs` (
	`call_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`output` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `mcp_outputs_created_at_idx` ON `mcp_outputs` (`created_at`);