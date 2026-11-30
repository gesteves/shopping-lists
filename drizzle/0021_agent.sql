-- The MCP client kind of a change (#222): Claude, ChatGPT, or another AI.
-- The rows from before have none: the app shows "AI". `owner_only` marks a
-- change through MCP on a private list: only its owner gets it.
ALTER TABLE `activity` ADD `agent` text;--> statement-breakpoint
ALTER TABLE `activity` ADD `owner_only` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `inbox_entries` ADD `agent` text;--> statement-breakpoint
ALTER TABLE `items` ADD `updated_agent` text;--> statement-breakpoint
ALTER TABLE `lists` ADD `updated_agent` text;--> statement-breakpoint
ALTER TABLE `sections` ADD `updated_agent` text;