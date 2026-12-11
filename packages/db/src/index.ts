import path from 'path';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

export const ROOT = path.resolve(__dirname, '..', '..', '..');
dotenv.config({ path: path.join(ROOT, '.env') });

if (process.env.ZURY_DB === 'toolsdb' && process.env.TOOL_TOOLSDB_USER && process.env.TOOL_TOOLSDB_PASSWORD) {
  const user = process.env.TOOL_TOOLSDB_USER;
  process.env.DATABASE_URL = `mysql://${encodeURIComponent(user)}:${encodeURIComponent(process.env.TOOL_TOOLSDB_PASSWORD)}@tools.db.svc.wikimedia.cloud:3306/${user}__zury?connection_limit=5&pool_timeout=20`;
}

export const prisma = new PrismaClient();
export * from '@prisma/client';
