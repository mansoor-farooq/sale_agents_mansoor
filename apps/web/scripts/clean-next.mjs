import { rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

// Only remove Next's generated dev output. Source, dependencies, and database
// files are intentionally outside this target.
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const nextDir = resolve(appDir, '.next');
const quarantineDir = resolve(appDir, `.next.stale-${Date.now()}`);
try {
  // Rename is atomic and does not wait on individual generated files. The next
  // process therefore always starts with a new build directory, even on Windows.
  await rename(nextDir, quarantineDir);
} catch (error) {
  // No existing .next is already a clean state. If another dev process owns the
  // directory, fail clearly instead of serving a mixed/stale build manifest.
  if (error?.code === 'ENOENT') {
    process.exit(0);
  }
  if (error?.code === 'EPERM' || error?.code === 'EBUSY') {
    throw new Error('A previous Next.js dev process is still using .next. Stop it before starting the web app.');
  }
  if (error?.code !== 'ENOENT') {
    throw error;
  }
}
