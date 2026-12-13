-- Chat: edited and pinned messages, temporary photos, and reactions.
-- AlterTable
ALTER TABLE `ChatMessage` ADD COLUMN `editedAt` DATETIME(3) NULL,
    ADD COLUMN `pinnedAt` DATETIME(3) NULL,
    ADD COLUMN `pinnedById` INTEGER NULL,
    ADD COLUMN `image` VARCHAR(255) NULL,
    ADD COLUMN `imageUntil` DATETIME(3) NULL;

-- CreateIndex
CREATE INDEX `ChatMessage_imageUntil_idx` ON `ChatMessage`(`imageUntil`);

-- CreateTable
CREATE TABLE `ChatReaction` (
    `messageId` INTEGER NOT NULL,
    `userId` INTEGER NOT NULL,
    `emoji` VARCHAR(16) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ChatReaction_messageId_idx`(`messageId`),
    PRIMARY KEY (`messageId`, `userId`, `emoji`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
