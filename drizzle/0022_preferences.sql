CREATE TABLE `preferences` (
	`user_id` text PRIMARY KEY NOT NULL,
	`emoji_shower` integer DEFAULT true NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
