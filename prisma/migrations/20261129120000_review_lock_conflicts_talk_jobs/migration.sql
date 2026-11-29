ALTER TABLE `Submission` ADD COLUMN `reviewLockBy` INTEGER NULL, ADD COLUMN `reviewLockUntil` DATETIME(3) NULL;

CREATE TABLE `ReviewConflict` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `contestId` INTEGER NOT NULL,
  `jurorId` INTEGER NOT NULL,
  `participantId` INTEGER NOT NULL,
  `createdById` INTEGER NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `ReviewConflict_contestId_jurorId_participantId_key`(`contestId`, `jurorId`, `participantId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `TalkJob` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `contestId` INTEGER NOT NULL,
  `submissionId` INTEGER NOT NULL,
  `wiki` VARCHAR(191) NOT NULL,
  `page` VARCHAR(1000) NOT NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'waiting',
  `error` TEXT NOT NULL,
  `createdById` INTEGER NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `doneAt` DATETIME(3) NULL,
  UNIQUE INDEX `TalkJob_contestId_submissionId_key`(`contestId`, `submissionId`),
  INDEX `TalkJob_contestId_status_idx`(`contestId`, `status`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `ReviewConflict` ADD CONSTRAINT `ReviewConflict_contestId_fkey` FOREIGN KEY (`contestId`) REFERENCES `Contest`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `TalkJob` ADD CONSTRAINT `TalkJob_contestId_fkey` FOREIGN KEY (`contestId`) REFERENCES `Contest`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
