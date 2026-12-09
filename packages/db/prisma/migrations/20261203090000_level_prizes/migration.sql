-- Prizes given by a series or an edition (for every event below it), beside each event's own.
ALTER TABLE `EventSeries` ADD COLUMN `prizes` TEXT NOT NULL DEFAULT '[]';
ALTER TABLE `Edition` ADD COLUMN `prizes` TEXT NOT NULL DEFAULT '[]';
