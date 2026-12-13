-- Wiki medals get their own record, so they can be posted before (or without) the certificates being published.
-- CreateTable
CREATE TABLE `MedalPost` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `contestId` INTEGER NOT NULL,
    `userId` INTEGER NOT NULL,
    `kind` VARCHAR(1) NOT NULL,
    `postedAt` DATETIME(3) NULL,
    `error` VARCHAR(500) NOT NULL DEFAULT '',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `MedalPost_userId_idx`(`userId`),
    UNIQUE INDEX `MedalPost_contestId_userId_kind_key`(`contestId`, `userId`, `kind`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `MedalPost` ADD CONSTRAINT `MedalPost_contestId_fkey` FOREIGN KEY (`contestId`) REFERENCES `Contest`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `MedalPost` ADD CONSTRAINT `MedalPost_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- The medals already posted or tried, from the certificate records.
INSERT INTO `MedalPost` (`contestId`, `userId`, `kind`, `postedAt`, `error`)
SELECT `contestId`, `userId`, `kind`, `medalAt`, `medalError` FROM `CertificateIssue` WHERE `medalAt` IS NOT NULL OR `medalError` <> '';
