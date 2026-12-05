-- Photo events: each entry's award category.
ALTER TABLE `Submission` ADD COLUMN `award` VARCHAR(80) NOT NULL DEFAULT '';
