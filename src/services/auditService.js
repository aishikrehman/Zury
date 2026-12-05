const prisma = require('../config/prisma');

function record({ actorId = null, contestId = null, action, entityType, entityId = null, details = null }, client = prisma) {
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

module.exports = { record };
