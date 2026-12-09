-- Photo events, per round: [{ note, paused, jurors: [userId] }], round 1 first.
ALTER TABLE `ContestSettings` ADD COLUMN `roundMeta` TEXT NOT NULL DEFAULT '[]';
-- A juror's favourite photos (their own list, like Montage's faves).
CREATE TABLE `Fave` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `contestId` INT NOT NULL,
  `userId` INT NOT NULL,
  `submissionId` INT NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `Fave_userId_submissionId_key`(`userId`, `submissionId`),
  INDEX `Fave_contestId_userId_idx`(`contestId`, `userId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
