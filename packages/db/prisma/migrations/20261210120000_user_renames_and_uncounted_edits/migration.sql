-- People are matched by their permanent Wikimedia id: a renamed account keeps its row, its earlier names are kept
-- (one per line) and the time its name was last checked against the wikis.
-- AlterTable
ALTER TABLE `User` ADD COLUMN `formerNames` VARCHAR(2000) NOT NULL DEFAULT '',
    ADD COLUMN `nameCheckedAt` DATETIME(3) NULL;

-- Tracked edits that were reverted or deleted (or whose page was deleted) are kept but not counted.
-- AlterTable
ALTER TABLE `Contribution` ADD COLUMN `excluded` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `excludedWhy` VARCHAR(20) NOT NULL DEFAULT '',
    ADD COLUMN `checkedAt` DATETIME(3) NULL;

-- CreateIndex
CREATE INDEX `Contribution_contestId_excluded_idx` ON `Contribution`(`contestId`, `excluded`);

-- CreateIndex
CREATE INDEX `Contribution_userId_idx` ON `Contribution`(`userId`);
