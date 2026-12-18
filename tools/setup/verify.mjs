#!/usr/bin/env node
// Runs the checks that prove an install works and prints a pass/fail table.
//
//   pnpm verify                 # API jest + tsc, agent pytest
//   pnpm verify -- --smoke      # also build + boot the API once and probe /api/health
//   pnpm verify -- --skip-agent # API only
// Exit code is non-zero if any check fails.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { AGENT_DIR, ROOT, hasVenv, loadRootEnv, log, run, venvPython } from './lib.mjs';

const args = new Set(process.argv.slice(2));
const results = [];
const record = (name, ok, note = '') => results.push({ name, ok, note });

async function check(name, cmd, cmdArgs, opts) {
  log(`\n=== ${name} ===`);
  const code = await run(cmd, cmdArgs, opts);
  record(name, code === 0, code === 0 ? '' : `exit ${code}`);
}

await check('API unit tests (jest)', 'pnpm', ['--filter', '@infa/api', 'test']);
await check('API typecheck (tsc)', 'pnpm', ['--filter', '@infa/api', 'typecheck']);

if (args.has('--skip-agent')) {
  record('Agent tests (pytest)', true, 'skipped');
} else if (!hasVenv()) {
  record('Agent tests (pytest)', false, 'apps/agent/.venv missing - run: pnpm setup:local');
} else {
  await check('Agent tests (pytest)', venvPython(), ['-m', 'pytest', '-q'], { cwd: AGENT_DIR });
}

if (args.has('--smoke')) {
  log('\n=== API smoke (build, boot, probe) ===');
  const port = 5099;
  if ((await run('pnpm', ['--filter', '@infa/api', 'build'])) !== 0) {
    record('API smoke', false, 'build failed');
  } else {
    const child = spawn(process.execPath, ['dist/main'], {
      cwd: join(ROOT, 'apps', 'api'),
      env: { ...loadRootEnv(), ...process.env, API_PORT: String(port), LOG_FORMAT: 'json' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let firstLine = '';
    child.stdout.on('data', (d) => {
      if (!firstLine) firstLine = String(d).split('\n')[0];
    });
    let note = 'no response within 40s';
    let ok = false;
    const until = Date.now() + 40_000;
    while (Date.now() < until && child.exitCode === null) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) });
        const body = await res.json().catch(() => ({}));
        const rid = res.headers.get('x-request-id');
        let json = true;
        try { JSON.parse(firstLine); } catch { json = false; }
        ok = res.status === 200 && Boolean(rid) && json;
        note = `status ${res.status}, database=${body.database ?? '?'}, x-request-id ${rid ? 'present' : 'MISSING'}, JSON logs ${json ? 'yes' : 'NO'}`;
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    if (child.exitCode !== null) note = `API exited early (code ${child.exitCode})`;
    child.kill();
    record('API smoke', ok, note);
  }
}

log('\n=== Summary ===');
for (const r of results) log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.note ? `  (${r.note})` : ''}`);
const bad = results.filter((r) => !r.ok).length;
log(bad === 0 ? '\nAll checks passed.' : `\n${bad} check(s) failed.`);
process.exit(bad === 0 ? 0 : 1);
