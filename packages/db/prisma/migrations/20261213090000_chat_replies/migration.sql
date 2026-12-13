-- A chat message may answer an earlier message of the same chat.
-- AlterTable
ALTER TABLE `ChatMessage` ADD COLUMN `replyToId` INTEGER NULL;
