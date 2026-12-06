import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Repository root for both `src/` (tsx) and `dist/` (compiled) layouts. */
export const repoRoot = path.resolve(here, '../../..');

export const storageRoot = path.join(repoRoot, 'storage');
