// Shared helpers for setup-local.mjs and verify.mjs. Dependency-free (Node >= 20).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const AGENT_DIR = join(ROOT, 'apps', 'agent');
const IS_WIN = process.platform === 'win32';
// Only package-manager shims (pnpm.cmd, ...) need a shell on Windows. Real executables
// (python, docker, node) must NOT go through cmd.exe, which mangles quoted arguments.
const needsShell = (cmd) => IS_WIN && /^(pnpm|npm|npx)$/i.test(cmd);

export const log = (msg) => console.log(msg);
export const fail = (msg) => {
  console.error(`\nFAILED: ${msg}`);
  process.exit(1);
};

/** KEY=VALUE pairs from the repo-root .env (no expansion, quotes stripped). */
export function loadRootEnv() {
  const file = join(ROOT, '.env');
  const out = {};
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    const i = t.indexOf('=');
    if (!t || t.startsWith('#') || i <= 0) continue;
    out[t.slice(0, i).trim()] = t.slice(i + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/** Run a command, streaming output. Resolves with the exit code. Shim commands
 *  (pnpm) go through the shell as ONE fixed string (all arguments are constants in
 *  this repo), which also avoids Node's DEP0190 warning for shell + args array. */
export function run(cmd, args, { cwd = ROOT, env = {} } = {}) {
  return new Promise((res) => {
    const shell = needsShell(cmd);
    const child = shell
      ? spawn([cmd, ...args].join(' '), { cwd, env: { ...process.env, ...env }, stdio: 'inherit', shell: true })
      : spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: 'inherit' });
    child.on('error', () => res(127));
    child.on('close', (code) => res(code ?? 1));
  });
}

/** Run quietly and return { code, out }. */
export function capture(cmd, args, { cwd = ROOT } = {}) {
  const r = needsShell(cmd)
    ? spawnSync([cmd, ...args].join(' '), { cwd, encoding: 'utf8', shell: true })
    : spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  return { code: r.status ?? 127, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

export function portOpen(port, host = '127.0.0.1', timeoutMs = 800) {
  return new Promise((res) => {
    const s = net.connect({ port, host });
    const done = (ok) => {
      s.destroy();
      res(ok);
    };
    s.setTimeout(timeoutMs, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

export async function waitForPort(port, label, seconds = 60) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    if (await portOpen(port)) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  fail(`${label} did not open port ${port} within ${seconds}s`);
}

/** Path of the agent's virtualenv python, whether or not it exists yet. */
export function venvPython() {
  return IS_WIN
    ? join(AGENT_DIR, '.venv', 'Scripts', 'python.exe')
    : join(AGENT_DIR, '.venv', 'bin', 'python');
}

/** Find a system Python >= 3.11 (the agent targets modern typing syntax). */
export function findSystemPython() {
  const candidates = IS_WIN
    ? [['py', ['-3']], ['python', []], ['python3', []]]
    : [['python3', []], ['python', []]];
  for (const [cmd, pre] of candidates) {
    const r = capture(cmd, [...pre, '-c', 'import sys;print("%d.%d"%sys.version_info[:2])']);
    if (r.code !== 0) continue;
    const [maj, min] = r.out.split('.').map(Number);
    if (maj === 3 && min >= 11) return { cmd, pre, version: r.out };
  }
  return null;
}

export const hasVenv = () => existsSync(venvPython());
