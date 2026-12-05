-- Photo events judged in rounds: the later rounds' settings, the round under way, each entry's
-- round, and the reviews of rounds already closed.
ALTER TABLE `ContestSettings` ADD COLUMN `rounds` TEXT NOT NULL DEFAULT '[]', ADD COLUMN `currentRound` INTEGER NOT NULL DEFAULT 1;
ALTER TABLE `Submission` ADD COLUMN `round` INTEGER NOT NULL DEFAULT 1;
CREATE INDEX `Submission_contestId_round_idx` ON `Submission`(`contestId`, `round`);
CREATE TABLE `RoundReview` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `contestId` INTEGER NOT NULL,
  `submissionId` INTEGER NOT NULL,
  `jurorId` INTEGER NOT NULL,
  `round` INTEGER NOT NULL,
  `decision` VARCHAR(191) NOT NULL,
  `marks` TEXT NOT NULL,
  `points` DOUBLE NOT NULL DEFAULT 0,
  `comment` TEXT NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT '',
  `score` DOUBLE NULL,
  `createdAt` DATETIME(3) NOT NULL,
  INDEX `RoundReview_contestId_round_idx`(`contestId`, `round`),
  INDEX `RoundReview_submissionId_idx`(`submissionId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `RoundReview_submissionId_fkey` FOREIGN KEY (`submissionId`) REFERENCES `Submission`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
