// Run before the web server starts (npm start), as Zury 1's scripts/prepare-db.js did: applies
// the migrations not yet applied, with "prisma migrate deploy" only (reviewed, additive steps;
// never a reset, push or drop). The schema and migrations are Zury 1's, so normally none are pending.
// With "status" it only reports what is pending (read-only).
import path from 'path';
import { spawnSync } from 'child_process';
import './index'; // loads the root .env and, with ZURY_DB=toolsdb, composes DATABASE_URL

const command = process.argv[2] === 'status' ? 'status' : 'deploy';
const cli = require.resolve('prisma/build/index.js', { paths: [path.join(__dirname, '..')] });
const schema = path.join(__dirname, '..', 'prisma', 'schema.prisma');

const run = spawnSync(process.execPath, [cli, 'migrate', command, '--schema', schema], { stdio: 'inherit', env: process.env });
process.exit(run.status ?? 1);
