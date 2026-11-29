ALTER TABLE `activity` ADD `from_list_id` text;--> statement-breakpoint
-- The moves that are there: the column gets the list of the snapshot (#183).
UPDATE `activity` SET `from_list_id` = json_extract(`snapshot`, '$.fromListId') WHERE json_extract(`snapshot`, '$.fromListId') IS NOT NULL;--> statement-breakpoint
CREATE INDEX `activity_from_list_id_op_at_idx` ON `activity` (`from_list_id`,`op_at`) WHERE "activity"."from_list_id" IS NOT NULL;
