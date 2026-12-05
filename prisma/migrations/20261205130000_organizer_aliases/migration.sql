-- An organizer's former names, one per line: old addresses and events that still use them lead to it.
-- AlterTable
ALTER TABLE `Organizer` ADD COLUMN `aliases` VARCHAR(2000) NOT NULL DEFAULT '';

