-- An event's list (monuments, places or articles to cover), JSON: { n, text, items, at, error }.
ALTER TABLE `ContestSettings` ADD COLUMN `worklist` MEDIUMTEXT NOT NULL DEFAULT '{}';
