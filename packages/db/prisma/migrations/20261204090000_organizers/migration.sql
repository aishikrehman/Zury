-- Organizers: an event may name several organizing groups (affiliates, chapters, user groups,
-- teams), one per line; each group can have a page of its own with a profile.
ALTER TABLE `Contest` MODIFY `organizingCommunity` TEXT NOT NULL DEFAULT '';

CREATE TABLE `Organizer` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `slug` VARCHAR(191) NOT NULL,
  `name` VARCHAR(200) NOT NULL,
  `localName` VARCHAR(200) NOT NULL DEFAULT '',
  `kind` VARCHAR(20) NOT NULL DEFAULT '',
  `logoUrl` VARCHAR(500) NOT NULL DEFAULT '',
  `website` VARCHAR(500) NOT NULL DEFAULT '',
  `wikiPage` VARCHAR(500) NOT NULL DEFAULT '',
  `description` TEXT NOT NULL,
  `updatedById` INTEGER NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `Organizer_slug_key`(`slug`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
