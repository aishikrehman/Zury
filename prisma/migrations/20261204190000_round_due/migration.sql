-- Photo events: when round 1's judging should be done.
ALTER TABLE `ContestSettings` ADD COLUMN `round1Due` DATETIME(3) NULL;
