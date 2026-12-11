import path from 'path';
import { spawnSync } from 'child_process';
import './index';

const command = process.argv[2] === 'status' ? 'status' : 'deploy';
const cli = require.resolve('prisma/build/index.js', { paths: [path.join(__dirname, '..')] });
const schema = path.join(__dirname, '..', 'prisma', 'schema.prisma');

const run = spawnSync(process.execPath, [cli, 'migrate', command, '--schema', schema], { stdio: 'inherit', env: process.env });
process.exit(run.status ?? 1);
