-- New or improved entries: an improved article was created before the event and expanded during it.
ALTER TABLE `Submission` ADD COLUMN `kind` VARCHAR(10) NOT NULL DEFAULT 'new';
CREATE INDEX `Submission_contestId_kind_idx` ON `Submission`(`contestId`, `kind`);
