-- Lookups by entity and action in the audit log, and entries by date across events.
CREATE INDEX `AuditLog_entityType_entityId_idx` ON `AuditLog`(`entityType`, `entityId`);
CREATE INDEX `AuditLog_action_idx` ON `AuditLog`(`action`);
CREATE INDEX `Submission_submittedAt_idx` ON `Submission`(`submittedAt`);
