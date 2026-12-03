#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { constants as fs, closeSync, fstatSync, lstatSync, openSync, readdirSync, readFileSync, readSync,
  realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { linuxUserDirectories, sidecarDataDirectory } from '../compat/platform.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const LIMIT = 64 * 1024;
const HELP = 'node scripts/export-cachyos-diag.mjs (--local | --fixture FILE) [--json NEW_FILE] [--html NEW_FILE]';
const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const MARKERS = ['present', 'missing', 'unknown'];
const FRESH_SECONDS = 60; // RuntimeIntegration normally refreshes its health file every 10s.
class DiagnosticError extends Error {}
const invalid = () => { throw new DiagnosticError('Invalid diagnostic input.'); };

function readFixture(file) {
  // O_NONBLOCK also makes a substituted FIFO fail promptly before any read.
  const fd = openSync(file, fs.O_RDONLY | fs.O_NONBLOCK | fs.O_NOFOLLOW);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > LIMIT) invalid();
    const buffer = Buffer.alloc(LIMIT + 1);
    let length = 0;
    while (length < buffer.length) {
      const count = readSync(fd, buffer, length, buffer.length - length);
      if (count === 0) break;
      length += count;
    }
    if (length > LIMIT) invalid();
    const json = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length));
    return JSON.parse(json);
  } finally {
    closeSync(fd);
  }
}

function observeFile(file) {
  try {
    const st = lstatSync(file);
    if (st.isFile()) return { marker: 'present', mtime: st.mtimeMs };
  } catch (error) {
    if (error.code === 'ENOENT') return { marker: 'missing' };
  }
  return { marker: 'unknown' };
}

// Match the host-managed panel working directory and this Node executable by
// inode. /proc command lines, symlink targets, environments and sockets stay unread.
function observablePanelProcesses(panel) {
  const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino;
  let panelDirectory;
  try { panelDirectory = statSync(panel, { bigint: true }); } catch (error) {
    return error.code === 'ENOENT' ? 0 : null;
  }
  if (!panelDirectory.isDirectory()) return null;
  try {
    const node = statSync(process.execPath, { bigint: true });
    const uid = process.getuid();
    let count = 0;
    for (const pid of readdirSync('/proc')) {
      if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
      const dir = join('/proc', pid);
      try {
        if (statSync(dir).uid !== uid) continue;
        if (!sameFile(statSync(join(dir, 'cwd'), { bigint: true }), panelDirectory)) continue;
        if (sameFile(statSync(join(dir, 'exe'), { bigint: true }), node)) count++;
      } catch { /* Process exited or its metadata is private. */ }
    }
    return count;
  } catch { return null; }
}

function envPort(value, minimum = 1) {
  if (!value) return null;
  const number = Number(value);
  return /^\d{1,5}$/.test(value.trim()) && number >= minimum && number <= 65535 ? number : 'invalid';
}

function systemPythonVersion() {
  try {
    const output = execFileSync('/usr/bin/python3', ['-I', '-S', '--version'], {
      env: {}, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', timeout: 1500, maxBuffer: 128,
    });
    return /^Python (\d{1,3}\.\d{1,3}\.\d{1,3})\n?$/.exec(output)?.[1] ?? null;
  } catch { return null; }
}

function localObservations() {
  if (process.platform !== 'linux') throw new DiagnosticError('Local diagnostics require Linux.');
  const home = homedir();
  const env = process.env;
  // platformPaths() reads user settings and enumerates logs. Only use pure path helpers here.
  const profile = env.AG_PULSE_PROFILE || join(linuxUserDirectories(home, env).config, 'Antigravity');
  const data = sidecarDataDirectory(home, env);
  const panel = join(home, '.gemini', 'config', 'plugins', 'antigravity-pulse', 'sidecars', 'panel');
  const heartbeat = observeFile(join(data, 'integration-state.json'));
  const elapsed = Date.now() - heartbeat.mtime;
  const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'));
  return {
    versions: { dashboard: manifest.version, node: process.versions.node, python: systemPythonVersion() },
    service: {
      definition: observeFile(join(panel, 'sidecar.json')).marker,
      ownerMarker: observeFile(join(data, 'active-sidecar.json')).marker,
      observableNodeProcesses: observablePanelProcesses(panel),
    },
    ports: {
      panelEnv: envPort(env.ANTIGRAVITY_SIDECAR_WEB_PORT),
      bridgeEnv: envPort(env.AG_PULSE_REMOTE_BRIDGE_PORT, 1024),
      previewEnv: envPort(env.AG_PULSE_PORT),
      debugMarker: observeFile(join(profile, 'DevToolsActivePort')).marker,
    },
    recent: { heartbeat: heartbeat.marker, ageSeconds: elapsed >= 0 ? Math.floor(elapsed / 1000) : null },
  };
}

// Build a new tree from a closed schema. No fixture keys, free text or error messages are copied.
function version(value) {
  if (value === null || (typeof value === 'string' && VERSION.test(value))) return value;
  invalid();
}
function marker(value) {
  if (MARKERS.includes(value)) return value;
  invalid();
}
function port(value, minimum = 1) {
  if (value === null || value === 'invalid' || (Number.isInteger(value) && value >= minimum && value <= 65535)) return value;
  invalid();
}

function buildReport(raw, source) {
  const { versions, service, ports, recent } = raw ?? {};
  if (![versions, service, ports, recent].every(v => v && typeof v === 'object' && !Array.isArray(v))) invalid();
  const candidates = service.observableNodeProcesses;
  if (candidates !== null && (!Number.isSafeInteger(candidates) || candidates < 0)) invalid();
  const age = recent.ageSeconds;
  if (age !== null && (!Number.isSafeInteger(age) || age < 0 || recent.heartbeat !== 'present')) invalid();
  return {
    schemaVersion: 1, source,
    versions: { dashboard: version(versions.dashboard), node: version(versions.node), python: version(versions.python) },
    service: { definition: marker(service.definition), ownerMarker: marker(service.ownerMarker),
      observableNodeProcesses: candidates },
    ports: { panelEnv: port(ports.panelEnv), bridgeEnv: port(ports.bridgeEnv, 1024),
      previewEnv: port(ports.previewEnv), debugMarker: marker(ports.debugMarker) },
    recent: { heartbeat: marker(recent.heartbeat), ageSeconds: age,
      freshness: age === null ? 'unknown' : age <= FRESH_SECONDS ? 'recent' : 'stale' },
  };
}

// Last check on the exact bytes for both formats, before reserving any output.
export function assertShareable(text) {
  const forbidden = [
    /bearer|token|cookie|api[-_ ]?key|authorization|password|diag[_-]sentinel|sk-[\w-]+|gh[pousr]_|ya29\./i,
    /\beyJ[\w-]+\.[\w-]+\.[\w-]+/,
    /(?:\d{1,3}\.){3}\d{1,3}|\b(?:f[cd][\da-f]{2}|fe[89ab][\da-f]):|\.ts\.net\b/i,
    /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i,
    /(?:\/(?:home|Users)\/|[a-z]:[\\/]|\\\\|\/root\/|https?:\/\/)/i,
    /<(?:script|link|iframe|object|embed|base|img)\b|\s(?:src|srcset|href|action|on\w+)\s*=|@import\b|\burl\s*\(/i,
  ];
  if (forbidden.some(pattern => pattern.test(text))) throw new DiagnosticError('Diagnostic output blocked.');
}

function renderHtml({ source, versions, service, ports, recent }) {
  const mark = value => ({ present: '存在', missing: '缺失', unknown: '未知' })[value];
  const portText = value => value === null ? '未设置' : value === 'invalid' ? '无效' : String(value);
  const freshness = { recent: '近期有心跳', stale: '心跳已过期', unknown: '心跳未知' }[recent.freshness];
  // Every dynamic cell comes from buildReport's enum, version or integer validators.
  const rows = [
    ['Dashboard 源码版本', versions.dashboard], ['Node.js', versions.node], ['系统 Python', versions.python],
    ['受管侧车定义', mark(service.definition)], ['所有权标记', mark(service.ownerMarker)],
    ['面板目录中的可见 Node 候选进程数', service.observableNodeProcesses],
    ['面板端口环境变量', portText(ports.panelEnv)], ['桥接端口环境变量', portText(ports.bridgeEnv)],
    ['预览端口环境变量（默认 17891）', portText(ports.previewEnv)], ['调试端口标记', mark(ports.debugMarker)],
    ['集成心跳文件', mark(recent.heartbeat)], ['距上次更新（秒）', recent.ageSeconds],
  ].map(([name, value]) => `<tr><th scope="row">${name}</th><td>${value ?? '未知'}</td></tr>`).join('\n');
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>CachyOS · Dashboard 诊断</title><style>
:root{color-scheme:light;--bg:#f8f8f4;--ink:#162827;--line:#bccac5;--accent:#005950;--badge:#d6ebe3}
:root:has(#dark:checked){color-scheme:dark;--bg:#162422;--ink:#eefff8;--line:#49635d;--accent:#b1edce;--badge:#26423b}
body{max-width:48rem;margin:auto;padding:clamp(1rem,4vw,3rem);background:var(--bg);color:var(--ink);font:1rem/1.6 system-ui,sans-serif}
header{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap}
h1{font-size:clamp(1.4rem,5vw,2rem);margin:.5rem 0}label{cursor:pointer}
.badge{display:inline-block;color:var(--accent);background:var(--badge);padding:.2rem .75rem;border-radius:1rem;font-weight:650}
table{border-collapse:collapse;width:100%}caption{text-align:left;font-weight:bold;margin:1rem 0 .35rem}
td,th{border-bottom:1px solid var(--line);padding:.45rem .2rem;text-align:left}th{font-weight:500}td{text-align:right;font-variant-numeric:tabular-nums}
</style></head><body><header><h1>Dashboard 运行诊断</h1><label><input type="checkbox" id="dark"> 深色主题</label></header>
<p>${source === 'local' ? '本机只读采集' : '离线夹具'} · <span class="badge">${freshness}</span></p>
<table><caption>检查明细</caption><tbody>${rows}</tbody></table>
<p>心跳以文件更新时间为准，60 秒内视为近期。端口取自调用环境，所有权标记可能在服务退出后保留。</p>
</body></html>\n`;
}

function options(args) {
  const result = {};
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (!['--local', '--fixture', '--json', '--html'].includes(flag) || Object.hasOwn(result, flag)) invalid();
    const value = flag === '--local' ? true : args[++i];
    if (!value || (typeof value === 'string' && value.startsWith('--'))) invalid();
    result[flag] = value;
  }
  if (Boolean(result['--local']) === Boolean(result['--fixture'])) invalid();
  return result;
}

function reserveOutput(path) {
  const root = realpathSync(ROOT);
  const within = relative(root, resolve(path));
  const parts = within.split(sep);
  if (!within || isAbsolute(within) || parts[0] === '..' || parts[0].toLowerCase() === '.git') invalid();
  const name = parts.pop();
  // On Linux anchor every lookup to an open directory, including rollback.
  // A changed symlink cannot redirect a later open or unlink.
  let parent = root, dir;
  try {
    for (const part of parts) {
      const next = join(parent, part);
      if (process.platform === 'linux') {
        const fd = openSync(next, fs.O_DIRECTORY | fs.O_NOFOLLOW);
        if (dir !== undefined) closeSync(dir);
        dir = fd;
        parent = `/proc/self/fd/${dir}`;
      } else {
        if (lstatSync(next).isSymbolicLink()) invalid();
        parent = next;
      }
    }
    const file = join(parent, name);
    return { fd: openSync(file, 'wx', 0o600), file, dir };
  } catch (error) {
    if (dir !== undefined) closeSync(dir);
    throw error;
  }
}

function main(args) {
  if (args.length === 1 && ['-h', '--help'].includes(args[0])) return console.log(HELP);
  const opts = options(args);
  const source = opts['--local'] ? 'local' : 'fixture';
  const report = buildReport(source === 'local' ? localObservations() : readFixture(opts['--fixture']), source);
  const json = JSON.stringify(report, null, 2) + '\n';
  assertShareable(json);
  const outputs = [];
  if (opts['--json']) outputs.push([opts['--json'], json]);
  if (opts['--html']) {
    const html = renderHtml(report);
    assertShareable(html);
    outputs.push([opts['--html'], html]);
  }
  if (!outputs.length) return process.stdout.write(json);
  const opened = [];
  try {
    for (const [path] of outputs) opened.push(reserveOutput(path));
    opened.forEach(({ fd }, i) => writeFileSync(fd, outputs[i][1]));
  } catch (error) {
    for (const { file } of opened) unlinkSync(file);
    throw error;
  } finally {
    for (const { fd, dir } of opened) {
      closeSync(fd);
      if (dir !== undefined) closeSync(dir);
    }
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try { main(process.argv.slice(2)); } catch (error) {
    console.error(error instanceof DiagnosticError ? error.message : 'Unable to read input or create diagnostic output.');
    process.exitCode = 1;
  }
}
