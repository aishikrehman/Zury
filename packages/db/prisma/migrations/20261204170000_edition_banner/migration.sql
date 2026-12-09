-- An edition may have a banner of its own; its events use it when they have none.
ALTER TABLE `Edition` ADD COLUMN `bannerUrl` TEXT NULL;
