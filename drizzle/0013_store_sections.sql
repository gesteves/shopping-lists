CREATE TABLE `name_sections` (
	`name_key` text PRIMARY KEY NOT NULL,
	`section` text NOT NULL,
	`auto` integer NOT NULL,
	`version` text NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `items` ADD `section` text;--> statement-breakpoint
ALTER TABLE `items` ADD `section_auto` integer DEFAULT true NOT NULL;