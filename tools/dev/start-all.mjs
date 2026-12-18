import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const rootDir = fileURLToPath(new URL('../..', import.meta.url));

function loadRootEnv() {
  const rootEnvPath = resolve(rootDir, '.env');
  if (!existsSync(rootEnvPath)) return;

  for (const line of readFileSync(rootEnvPath, 'utf8').split(/\r?\n/)) {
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
const apiPort = Number(process.env.API_PORT ?? process.env.PORT ?? 5001);
const webPort = Number(process.env.WEB_PORT ?? 5000);
const agentPort = Number(process.env.AGENT_PORT ?? 5002);
process.env.AGENT_SERVICE_URL = `http://127.0.0.1:${agentPort}`;
const pnpmProcess = (args) => process.platform === 'win32'
  ? { command: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `pnpm ${args.join(' ')}`] }
  : { command: 'pnpm', args };
const apiDev = pnpmProcess(['--filter', '@infa/api', 'dev']);
const webDev = pnpmProcess(['--filter', '@infa/web', 'dev']);
const services = [
  {
    name: 'api',
    port: apiPort,
    healthUrl: `http://127.0.0.1:${apiPort}/api/health`,
    command: apiDev.command,
    args: apiDev.args,
    cwd: rootDir,
    processPatterns: ['nest.js start --watch', '--filter @infa/api dev'],
    expected: (body) => body.includes('"service":"infa-api"'),
  },
  {
    name: 'web',
    port: webPort,
    healthUrl: `http://127.0.0.1:${webPort}/dashboard`,
    probeTimeoutMs: 45_000,
    command: webDev.command,
    args: webDev.args,
    cwd: rootDir,
    processPatterns: [`next dev -H 0.0.0.0 -p ${webPort}`, '--filter @infa/web dev'],
    expected: (body) => body.includes('Sales Agent Team'),
  },
  {
    name: 'agent',
    port: agentPort,
    healthUrl: `http://127.0.0.1:${agentPort}/health`,
    command: resolve(rootDir, 'apps/agent/.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'),
    args: ['-m', 'uvicorn', 'main:app', '--host', '0.0.0.0', '--port', String(agentPort), '--reload'],
    cwd: resolve(rootDir, 'apps/agent'),
    processPatterns: ['uvicorn main:app'],
    expected: (body) => body.includes('agent_graph_ready'),
  },
];

const children = new Map();
let shuttingDown = false;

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

function stopPid(pid) {
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      // A watcher may exit between process discovery and taskkill.
    }
  } else {
    try { process.kill(pid, 'SIGTERM'); } catch { /* already stopped */ }
  }
}

function projectProcessIds(patterns) {
  if (process.platform === 'win32') {
    const command = '$ErrorActionPreference="SilentlyContinue"; Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress';
    const output = execFileSync('powershell.exe', ['-NoProfile', '-Command', command], { encoding: 'utf8' });
    const rows = output.trim() ? JSON.parse(output) : [];
    const list = Array.isArray(rows) ? rows : [rows];
    return list
      .filter((row) => row?.CommandLine?.includes(rootDir) && patterns.some((pattern) => row.CommandLine.includes(pattern)))
      .map((row) => Number(row.ProcessId))
      .filter((pid) => pid > 0 && pid !== process.pid);
  }
  const output = execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' });
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .map((line) => ({ pid: Number(line.split(/\s+/, 1)[0]), command: line }))
    .filter((row) => row.pid > 0 && row.pid !== process.pid && row.command.includes(rootDir) && patterns.some((pattern) => row.command.includes(pattern)))
    .map((row) => row.pid);
}

async function probe(service) {
  try {
    const response = await fetch(`${service.healthUrl}${service.healthUrl.includes('?') ? '&' : '?'}startupCheck=${Date.now()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(service.probeTimeoutMs ?? 1200),
    });
    const body = await response.text();
    return response.ok && service.expected(body);
  } catch {
    return false;
  }
}

async function stopExistingServices() {
  const stalePids = new Set();
  for (const service of services) {
    projectProcessIds(service.processPatterns).forEach((pid) => stalePids.add(pid));
  }
  if (stalePids.size > 0) {
    console.log(`[dev] stopping existing project process(es): ${[...stalePids].join(', ')}`);
    [...stalePids].forEach(stopPid);
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 700));
  }
  for (const service of services) {
    const pids = listeningPids(service.port);
    if (pids.length === 0) continue;
    if (!(await probe(service))) {
      throw new Error(`Port ${service.port} is occupied, but it is not a healthy ${service.name} service. Refusing to terminate an unknown process.`);
    }
    console.log(`[dev] stopping existing ${service.name} process(es): ${pids.join(', ')}`);
    pids.forEach(stopPid);
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
}

function start(service) {
  if (service.name === 'agent' && !existsSync(service.command)) {
    throw new Error(`Python virtual environment not found at ${service.command}`);
  }
  const childEnv = { ...process.env };
  if (service.name === 'api') childEnv.PORT = String(service.port);
  if (service.name === 'web') childEnv.WEB_PORT = String(service.port);
  if (service.name === 'agent') childEnv.AGENT_PORT = String(service.port);
  if (childEnv.NO_COLOR) delete childEnv.FORCE_COLOR;
  else childEnv.FORCE_COLOR = '1';
  const child = spawn(service.command, service.args, {
    cwd: service.cwd,
    env: childEnv,
    stdio: ['inherit', 'pipe', 'pipe'],
    windowsHide: false,
  });
  child.stdout.on('data', (chunk) => process.stdout.write(`[${service.name}] ${chunk}`));
  child.stderr.on('data', (chunk) => process.stderr.write(`[${service.name}] ${chunk}`));
  child.on('exit', (code, signal) => {
    if (!shuttingDown && code !== 0) {
      console.error(`[dev] ${service.name} exited (code=${code ?? 'null'}, signal=${signal ?? 'none'})`);
      void shutdown(code || 1);
    }
  });
  children.set(service.name, child);
}

async function waitForHealth(service) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (await probe(service)) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
  }
  throw new Error(`${service.name} did not become healthy on port ${service.port} within 90 seconds.`);
}

async function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\n[dev] stopping API, web and agent...');
  for (const child of children.values()) {
    if (child.pid) stopPid(child.pid);
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
  process.exitCode = exitCode;
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));

try {
  await stopExistingServices();
  services.forEach(start);
  await Promise.all(services.map(waitForHealth));
  console.log('\n[dev] all services are ready:');
  console.log('      Web   http://localhost:5000');
  console.log('      API   http://localhost:5001/api/health');
  console.log(`      Agent http://localhost:${agentPort}/health`);
  console.log('[dev] press Ctrl+C once to stop all three services.');
  await new Promise(() => {});
} catch (error) {
  console.error(`[dev] startup failed: ${error instanceof Error ? error.message : String(error)}`);
  await shutdown(1);
}
