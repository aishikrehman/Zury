-- Recognition: certificate and wiki medal designs (event, edition or series), and the certificates
-- given out when an event publishes them (kept from then on).
CREATE TABLE `CertificateTemplate` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `type` VARCHAR(12) NOT NULL DEFAULT 'certificate',
  `level` VARCHAR(10) NOT NULL,
  `levelId` INTEGER NOT NULL,
  `name` VARCHAR(200) NOT NULL,
  `audience` VARCHAR(12) NOT NULL DEFAULT 'participant',
  `minAccepted` INTEGER NOT NULL DEFAULT 0,
  `maxRank` INTEGER NOT NULL DEFAULT 0,
  `minReviews` INTEGER NOT NULL DEFAULT 1,
  `body` MEDIUMTEXT NOT NULL,
  `sort` INTEGER NOT NULL DEFAULT 0,
  `createdById` INTEGER NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  INDEX `CertificateTemplate_level_levelId_idx`(`level`, `levelId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `CertificateIssue` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `contestId` INTEGER NOT NULL,
  `userId` INTEGER NOT NULL,
  `kind` VARCHAR(1) NOT NULL,
  `facts` TEXT NOT NULL,
  `issuedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `issuedById` INTEGER NULL,
  `medalAt` DATETIME(3) NULL,
  `medalError` VARCHAR(500) NOT NULL DEFAULT '',
  UNIQUE INDEX `CertificateIssue_contestId_userId_kind_key`(`contestId`, `userId`, `kind`),
  INDEX `CertificateIssue_userId_idx`(`userId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `CertificateIssue` ADD CONSTRAINT `CertificateIssue_contestId_fkey` FOREIGN KEY (`contestId`) REFERENCES `Contest`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `CertificateIssue` ADD CONSTRAINT `CertificateIssue_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `ContestSettings` ADD COLUMN `certificatesAt` DATETIME(3) NULL;
