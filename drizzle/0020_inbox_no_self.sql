-- The inbox has no entries for the changes of the reader any more (#216).
DELETE FROM `inbox_entries` WHERE `self` = 1;--> statement-breakpoint
ALTER TABLE `inbox_entries` DROP COLUMN `self`;
