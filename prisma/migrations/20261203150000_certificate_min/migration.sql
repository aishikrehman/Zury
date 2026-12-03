-- Accepted entries one needs for the certificate (0: no certificate).
ALTER TABLE `ContestSettings` ADD COLUMN `certificateMin` INTEGER NOT NULL DEFAULT 1;
