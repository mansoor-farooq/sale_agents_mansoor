import { existsSync, readFileSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const nextDir = resolve(appDir, '.next');

function loadRootEnv() {
  const rootEnvPath = resolve(appDir, '../../.env');
  if (!existsSync(rootEnvPath)) return;

  const contents = readFileSync(rootEnvPath, 'utf8');
  for (const line of contents.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator <= 0) continue;

    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadRootEnv();
const port = Number(process.env.WEB_PORT ?? 5000);
const baseUrl = `http://127.0.0.1:${port}`;

async function inspectExistingServer() {
  try {
    const page = await fetch(`${baseUrl}/login?startupCheck=${Date.now()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(1500),
    });
    const html = await page.text();
    if (!page.ok || !html.includes('Sales Agent Team')) return { ours: false, healthy: false };

    const script = html.match(/<script[^>]+src="([^"]+)/)?.[1];
    if (!script) return { ours: true, healthy: false };
    const bundle = await fetch(new URL(script, baseUrl), {
      cache: 'no-store',
      signal: AbortSignal.timeout(1500),
    });
    return { ours: true, healthy: bundle.ok };
  } catch {
    return { ours: false, healthy: false };
  }
}

function listeningPids(port) {
  if (process.platform === 'win32') {
    const output = execFileSync('netstat.exe', ['-ano', '-p', 'tcp'], { encoding: 'utf8' });
    return [...output.matchAll(new RegExp(`:${port}\\s+.*\\sLISTENING\\s+(\\d+)\\s*$`, 'gm'))]
      .map((match) => Number(match[1]))
      .filter((pid, index, all) => pid > 0 && all.indexOf(pid) === index);
  }

  const output = execFileSync('sh', ['-lc', `lsof -tiTCP:${port} -sTCP:LISTEN || true`], { encoding: 'utf8' });
  return output.split(/\s+/).map(Number).filter(Boolean);
}

function stopPids(pids) {
  for (const pid of pids) {
    if (process.platform === 'win32') {
      execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(pid, 'SIGTERM');
    }
  }
}

async function prepareOutput() {
  const existing = await inspectExistingServer();
  if (existing.healthy) {
    console.log(`Web app is already healthy on port ${port}; reusing it.`);
    return 'reuse';
  }
  const occupiedPids = listeningPids(port);
  if (occupiedPids.length > 0 && !existing.ours) {
    throw new Error(`Port ${port} is occupied by another service; refusing to terminate it.`);
  }
  if (existing.ours) {
    const pids = occupiedPids;
    if (pids.length === 0) throw new Error(`Unable to identify the stale Next.js process on port ${port}.`);
    console.log(`Stopping stale Next.js process(es) on port ${port}: ${pids.join(', ')}`);
    stopPids(pids);
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 350));
  }
  if (!existsSync(nextDir)) return;
  const quarantineDir = resolve(appDir, `.next.stale-${Date.now()}`);
  try {
    await rename(nextDir, quarantineDir);
  } catch (error) {
    if (!['EPERM', 'EBUSY'].includes(error?.code)) throw error;
    const server = await inspectExistingServer();
    if (!server.ours) throw new Error(`Port ${port} is occupied by another service; refusing to terminate it.`);
    const pids = listeningPids(port);
    if (pids.length === 0) throw new Error(`Unable to identify the stale Next.js process on port ${port}.`);
    console.log(`Stopping stale Next.js process(es) on port ${port}: ${pids.join(', ')}`);
    stopPids(pids);
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 350));
    await rename(nextDir, quarantineDir);
  }
}

const mode = await prepareOutput();
if (mode === 'reuse') process.exit(0);

const nextBin = resolve(appDir, 'node_modules/next/dist/bin/next');
const child = spawn(process.execPath, [nextBin, 'dev', '-H', '0.0.0.0', '-p', String(port)], {
  cwd: appDir,
  stdio: 'inherit',
  windowsHide: false,
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}

child.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
