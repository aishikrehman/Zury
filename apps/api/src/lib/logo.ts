import fs from 'fs';
import path from 'path';
import { ROOT } from '@zury/db';

export const LOGO_D = (fs.readFileSync(path.join(ROOT, 'apps', 'web', 'public', 'images', 'logo.svg'), 'utf8').match(/ d="([^"]+)"/) || [])[1] || '';
