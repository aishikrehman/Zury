// The audit log: who did what, when.
import { prisma, type Prisma } from '@zury/db';

/** The database, or a transaction inside it. */
export type Db = typeof prisma | Prisma.TransactionClient;

export interface AuditEntry {
  actorId?: number | null;
  contestId?: number | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  details?: unknown;
}

export function record({ actorId = null, contestId = null, action, entityType, entityId = null, details = null }: AuditEntry, client: Db = prisma) {
  return client.auditLog.create({
    data: {
      actorId,
      contestId,
      action,
      entityType,
      entityId: entityId == null ? null : String(entityId),
      details: details == null ? null : JSON.stringify(details),
    },
  });
}
