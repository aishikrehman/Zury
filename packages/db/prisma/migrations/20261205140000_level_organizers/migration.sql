-- The groups running a series or an edition (as an event's): its editions and events are theirs too.
ALTER TABLE `Edition` ADD COLUMN `organizingCommunity` TEXT NOT NULL DEFAULT '';
ALTER TABLE `EventSeries` ADD COLUMN `organizingCommunity` TEXT NOT NULL DEFAULT '';
