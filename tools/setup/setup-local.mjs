#!/usr/bin/env node
// One-command local setup. Safe to re-run: it never overwrites an existing .env,
// never prints secrets, and never creates user accounts.
//
//   pnpm setup:local                 # Docker for Postgres/Redis (if Docker is available)
//   pnpm setup:local -- --no-docker  # you already run Postgres + Redis yourself
//   pnpm setup:local -- --skip-agent # API/web only, no Python environment
//   pnpm setup:local -- --with-browsers  # also download Playwright Chromium (~150 MB)
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AGENT_DIR, ROOT, capture, fail, findSystemPython, hasVenv, loadRootEnv, log, portOpen, run, venvPython, waitForPort,
} from './lib.mjs';

const args = new Set(process.argv.slice(2));
const noDocker = args.has('--no-docker');
const skipAgent = args.has('--skip-agent');
const withBrowsers = args.has('--with-browsers');

const total = 7;
let n = 0;
const step = (title) => log(`\n[${++n}/${total}] ${title}`);

// 1 ---------------------------------------------------------------- prerequisites
step('Checking prerequisites');
const nodeMajor = Number(process.versions.node.split('.')[0]);
if (nodeMajor < 20) fail(`Node.js >= 20 required (found ${process.versions.node}).`);
log(`  node ${process.versions.node}  ok`);
const pnpm = capture('pnpm', ['--version']);
if (pnpm.code !== 0) fail('pnpm not found. Install it with: corepack enable   (or: npm i -g pnpm@10)');
log(`  pnpm ${pnpm.out}  ok`);
let py = null;
if (!skipAgent) {
  py = findSystemPython();
  if (!py) fail('Python >= 3.11 not found (needed for apps/agent). Install it or pass --skip-agent.');
  log(`  python ${py.version}  ok`);
}

// 2 ---------------------------------------------------------------- .env
step('Preparing .env');
const envPath = join(ROOT, '.env');
if (existsSync(envPath)) {
  log('  .env already exists - left untouched');
} else {
  copyFileSync(join(ROOT, '.env.example'), envPath);
  let text = readFileSync(envPath, 'utf8');
  const secret = () => randomBytes(32).toString('hex');
  const setIf = (key, isPlaceholder) => {
    const re = new RegExp(`^${key}=(.*)$`, 'm');
    const m = text.match(re);
    if (m && isPlaceholder(m[1].trim())) text = text.replace(re, `${key}=${secret()}`);
  };
  setIf('JWT_SECRET', (v) => v === '' || v.startsWith('change_this'));
  setIf('JWT_REFRESH_SECRET', (v) => v === '' || v.startsWith('change_this'));
  setIf('INTERNAL_AGENT_SECRET', (v) => v === '');
  writeFileSync(envPath, text);
  log('  created .env from .env.example with freshly generated JWT/internal secrets (not printed)');
  log('  add provider/LLM API keys to .env only for integrations you want to use');
}

// 3 ---------------------------------------------------------------- Postgres + Redis
step('Postgres and Redis');
const pgUp = await portOpen(5432);
const redisUp = await portOpen(6379);
if (pgUp && redisUp) {
  log('  ports 5432 and 6379 already accepting connections - skipping Docker');
} else if (noDocker) {
  // Migrations need Postgres; Redis is only needed to run the app, so it is a warning.
  if (!pgUp) fail('--no-docker given but Postgres is not reachable on port 5432. Start it (with pgvector), or drop --no-docker.');
  if (!redisUp) log('  WARNING: Redis is not reachable on 6379. Install can continue, but start Redis before `pnpm dev`.');
} else {
  const dc = capture('docker', ['compose', 'version']);
  if (dc.code !== 0) fail('Docker Compose not available. Install Docker Desktop, or start Postgres+Redis yourself and re-run with --no-docker.');
  const code = await run('docker', ['compose', 'up', '-d', 'postgres', 'redis']);
  if (code !== 0) fail('docker compose up failed (see output above).');
  await waitForPort(5432, 'Postgres');
  await waitForPort(6379, 'Redis');
  log('  Postgres and Redis are up');
}

// 4 ---------------------------------------------------------------- JS dependencies
step('Installing JavaScript dependencies (pnpm install --frozen-lockfile)');
if ((await run('pnpm', ['install', '--frozen-lockfile'])) !== 0) fail('pnpm install failed.');

// 5 ---------------------------------------------------------------- build + database
step('Building shared types and preparing the database');
// Prisma only auto-loads apps/api/.env, so hand it the repo-root .env explicitly (a variable
// already set in your shell still wins). `migrate deploy` is non-interactive and never resets data.
const dbEnv = { ...loadRootEnv(), ...process.env };
for (const a of [
  ['--filter', '@infa/shared-types', 'build'],
  ['--filter', '@infa/api', 'exec', 'prisma', 'generate'],
  ['--filter', '@infa/api', 'exec', 'prisma', 'migrate', 'deploy'],
]) {
  if ((await run('pnpm', a, { env: dbEnv })) !== 0) {
    fail(`pnpm ${a.join(' ')} failed. If it is "migrate deploy", check DATABASE_URL in .env matches your Postgres (user, password and database must exist, and the pgvector extension must be installable).`);
  }
}

// 6 ---------------------------------------------------------------- agent venv
step('Python environment for apps/agent');
if (skipAgent) {
  log('  skipped (--skip-agent)');
} else {
  if (!hasVenv()) {
    if ((await run(py.cmd, [...py.pre, '-m', 'venv', '.venv'], { cwd: AGENT_DIR })) !== 0) fail('creating apps/agent/.venv failed.');
  } else {
    log('  apps/agent/.venv already exists - reusing');
  }
  if ((await run(venvPython(), ['-m', 'pip', 'install', '-r', 'requirements.txt'], { cwd: AGENT_DIR })) !== 0) fail('pip install -r requirements.txt failed.');
  if (withBrowsers) {
    if ((await run(venvPython(), ['-m', 'playwright', 'install', 'chromium'], { cwd: AGENT_DIR })) !== 0) fail('playwright install chromium failed.');
  } else {
    log('  Playwright browsers NOT downloaded (run with --with-browsers if you need live scraping)');
  }
}

// 7 ---------------------------------------------------------------- done
step('Done');
log(`
Next:
  pnpm verify              run the test suites (add -- --smoke to also boot the API once)
  pnpm dev                 start API (http://localhost:5001/api/health), web (:3000) and agent (:8001)
First login needs an admin account. Set PLATFORM_BOOTSTRAP_PASSWORD in your shell, then:
  pnpm --filter @infa/api db:bootstrap-admins
(setup never creates accounts or passwords for you.)`);
