import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync,
  symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertShareable } from '../../scripts/export-cachyos-diag.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const cli = join(root, 'scripts', 'export-cachyos-diag.mjs');
const fixture = join(root, 'scripts', 'fixtures', 'cachyos-diag.json');
const sample = () => JSON.parse(readFileSync(fixture, 'utf8'));
const probes = [
  'Bearer DIAG_SENTINEL', 'sk-synthetic-secret', 'ya29.fixture', 'Cookie: a=private',
  'api_key=fixture', 'access_token=fixture', '172.19.0.7', '192.168.12.34', '100.64.0.7',
  'fd12:3456::1', 'fe80::12', 'fixture.lab.ts.net', 'a1234567-0123-4567-abcd-abcdef123456',
  '/home/fixture-private/secret', 'C:\\Users\\fixture-private', '/Users/fixture-private',
  'https://fixture.invalid', 'http://fixture.invalid', 'eyJmaXh0dXJl.e30.c2FtcGxl',
];
const injection = '</td><script>window.DIAG_SENTINEL=1</script><img src=x onerror=alert(1)>';
function temporary(t) {
  const dir = mkdtempSync(join(root, '.diag-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function run(args, env = {}) {
  // In particular, never pass the caller's host/sidecar environment into a probe.
  return spawnSync(process.execPath, [cli, ...args], {
    env: { SystemRoot: process.env.SystemRoot, ...env }, encoding: 'utf8', timeout: 5000,
  });
}
function success(result) {
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
}
function rejected(result) {
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /^(Invalid diagnostic input\.|Unable to read input or create diagnostic output\.)\n$/);
}
function put(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

test('fixture JSON and self-contained HTML drop unknown private keys and text at all depths', t => {
  const dir = temporary(t);
  const input = sample();
  const noisy = { messages: [injection, ...probes], [injection]: 'synthetic private conversation' };
  for (const section of Object.values(input)) Object.assign(section, noisy);
  Object.assign(input, noisy, JSON.parse('{"__proto__":{"python":"injected"}}'));
  const path = join(dir, 'fixture.json'), json = join(dir, 'diag.json'), html = join(dir, 'diag.html');
  put(path, JSON.stringify(input));
  const result = run(['--fixture', path, '--json', json, '--html', html]);
  success(result);
  assert.equal(result.stdout, '');
  const text = readFileSync(json, 'utf8'), page = readFileSync(html, 'utf8');
  const clean = sample();
  assert.deepEqual(JSON.parse(text), { schemaVersion: 1, source: 'fixture', ...clean,
    recent: { ...clean.recent, freshness: 'recent' } });
  assert.equal(run(['--fixture', path]).stdout, text);
  for (const secret of [...probes, injection, 'synthetic private conversation', dir]) {
    assert.equal((page + text).includes(secret), false);
  }
  assert.doesNotMatch(page, /https?:|(?:href|src|action)\s*=|<script|\bon\w+=|@import|url\s*\(/i);
  assert.match(page, /default-src 'none'/);
  assert.match(page, /#dark:checked/);
  assert.match(page, /type="checkbox" id="dark"/);
  for (const value of ['32123', '9', '近期有心跳', ...Object.values(clean.versions)]) assert.ok(page.includes(value));
  if (process.platform !== 'win32') assert.equal(lstatSync(json).mode & 0o777, 0o600);
});

test('final byte guard blocks synthetic sensitive patterns in either output format', () => {
  for (const probe of [...probes, 'DIAG_SENTINEL', injection, 'url(//fixture.invalid/style)']) {
    assert.throws(() => assertShareable(JSON.stringify({ extra: probe })), /output blocked/);
    assert.throws(() => assertShareable('<p>' + probe + '</p>'), /output blocked/);
  }
});

test('conflicting modes, duplicate flags, missing values and malformed fixtures fail privately', t => {
  const dir = temporary(t);
  const path = join(dir, 'DIAG_SENTINEL'), output = join(dir, 'diag.json');
  for (const args of [[], ['--local', '--fixture', path], ['--html', output], ['--fixture'],
    ['--fixture', '--json', output], ['--fixture', fixture, '--json'], ['--local', '--local'],
    ['--fixture', fixture, '--json', output, '--json', output], ['DIAG_SENTINEL'], ['--fixture', path]]) {
    rejected(run(args));
  }
  for (const bad of ['{DIAG_SENTINEL', 'null', '[]', '{}', '"private"', ' '.repeat(65537)]) {
    put(path, bad);
    rejected(run(['--fixture', path, '--json', output]));
    assert.ok(!existsSync(output));
  }
  rejected(run(['--fixture', dir]));
});

test('untrusted values in known slots cannot become markup, versions, portable paths or numeric metrics', t => {
  const dir = temporary(t), input = join(dir, 'fixture.json'), html = join(dir, 'diag.html');
  const cases = [
    ['versions', 'node', '1.2.3.4'], ['versions', 'dashboard', '1.0.13' + injection],
    ['versions', 'python', ['3.14.10']], ['service', 'definition', '/home/fixture'],
    ['service', 'observableNodeProcesses', -1], ['ports', 'debugMarker', { status: 'present' }], ['ports', 'panelEnv', '1234'],
    ['ports', 'bridgeEnv', 1023], ['ports', 'previewEnv', 65536], ['recent', 'ageSeconds', -1],
    ['recent', 'ageSeconds', 1.5], ['recent', 'heartbeat', 'missing'],
    ['recent', 'ageSeconds', Number.MAX_SAFE_INTEGER + 1],
  ];
  for (const [section, key, value] of cases) {
    const raw = sample();
    raw[section][key] = value;
    put(input, JSON.stringify(raw));
    rejected(run(['--fixture', input, '--html', html]));
    assert.ok(!existsSync(html));
  }
});

test('age classification includes the boundary, preserves zero and handles unknown observations', t => {
  const file = join(temporary(t), 'fixture.json');
  for (const [age, freshness] of [[0, 'recent'], [60, 'recent'], [61, 'stale'], [null, 'unknown']]) {
    const raw = sample();
    raw.recent.ageSeconds = age;
    raw.ports.panelEnv = 65535;
    raw.ports.bridgeEnv = 1024;
    put(file, JSON.stringify(raw));
    const result = run(['--fixture', file]);
    success(result);
    assert.deepEqual(JSON.parse(result.stdout).recent, { heartbeat: 'present', ageSeconds: age, freshness });
  }
});

test('exports reserve new files together, preserve originals, and reject paths outside the checkout', t => {
  const dir = temporary(t), json = join(dir, 'new'), existing = join(dir, 'keep');
  put(existing, 'original');
  for (const dest of [existing, json, join(dir, 'missing', 'file'), join(root, '..', 'DIAG_SENTINEL'),
    join(root, '.git', 'DIAG_SENTINEL')]) {
    rejected(run(['--fixture', fixture, '--json', json, '--html', dest]));
    assert.ok(!existsSync(json));
    assert.equal(readFileSync(existing, 'utf8'), 'original');
  }
  rejected(run(['--fixture', existing, '--json', existing]));
  rejected(run(['--fixture', fixture, '--json', fixture]));
});

test('symlinks and special files cannot redirect or hang the CLI', { skip: process.platform !== 'linux' }, t => {
  const dir = temporary(t), fifo = join(dir, 'pipe');
  symlinkSync(fixture, join(dir, 'input'));
  symlinkSync(dir, join(dir, 'redirect'));
  rejected(run(['--fixture', join(dir, 'input')]));
  rejected(run(['--fixture', fixture, '--json', join(dir, 'redirect', 'new')]));
  rejected(run(['--fixture', fixture, '--html', join(dir, 'input')]));
  assert.equal(spawnSync('mkfifo', [fifo]).status, 0);
  rejected(run(['--fixture', fifo]));
  assert.ok(!existsSync(join(dir, 'new')));
});

test('local mode reads marker metadata with custom paths and distinguishes stale, missing and inaccessible', {
  skip: process.platform !== 'linux',
}, t => {
  const home = temporary(t), data = join(home, '数据 目录'), profile = join(home, '配置');
  const env = { HOME: home, ANTIGRAVITY_EXECUTABLE_DATA_DIR: data, AG_PULSE_PROFILE: profile,
    ANTIGRAVITY_SIDECAR_WEB_PORT: '65535', AG_PULSE_REMOTE_BRIDGE_PORT: '80', AG_PULSE_PORT: 'DIAG_SENTINEL' };
  const heartbeat = join(data, 'integration-state.json');
  put(heartbeat, injection);
  chmodSync(heartbeat, 0); // The check works even when opening the body is forbidden.
  const old = new Date(Date.now() - 121000);
  utimesSync(heartbeat, old, old);
  put(join(data, 'active-sidecar.json'), 'DIAG_SENTINEL');
  mkdirSync(join(profile, 'DevToolsActivePort'), { recursive: true });
  const result = run(['--local'], env);
  success(result);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.service, { definition: 'missing', ownerMarker: 'present', observableNodeProcesses: 0 });
  assert.deepEqual(report.ports, { panelEnv: 65535, bridgeEnv: 'invalid', previewEnv: 'invalid', debugMarker: 'unknown' });
  assert.equal(report.recent.freshness, 'stale');
  assert.ok(report.recent.ageSeconds >= 120);
  assert.ok(!result.stdout.includes(home));
  chmodSync(heartbeat, 0o600);
  rmSync(heartbeat);
  symlinkSync(join(data, 'active-sidecar.json'), heartbeat);
  assert.deepEqual(JSON.parse(run(['--local'], env).stdout).recent,
    { heartbeat: 'unknown', ageSeconds: null, freshness: 'unknown' });
});

test('local default XDG profile and data markers work without changing the source tree', {
  skip: process.platform !== 'linux',
}, async t => {
  const home = temporary(t), config = join(home, 'xdg 配置');
  const env = { HOME: home, XDG_CONFIG_HOME: config };
  put(join(config, 'Antigravity', 'DevToolsActivePort'), 'DIAG_SENTINEL');
  const panel = join(home, '.gemini/config/plugins/antigravity-pulse/sidecars/panel');
  put(join(panel, 'sidecar.json'), injection);
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 60000)'], { cwd: panel, env: {}, stdio: 'ignore' });
  await once(child, 'spawn');
  t.after(async () => {
    const exit = once(child, 'exit');
    child.kill();
    await exit;
  });
  const result = run(['--local'], env);
  success(result);
  const report = JSON.parse(result.stdout);
  assert.equal(report.source, 'local');
  assert.equal(report.ports.debugMarker, 'present');
  assert.equal(report.service.definition, 'present');
  assert.equal(report.service.observableNodeProcesses, 1);
  assert.deepEqual(report.recent, { heartbeat: 'missing', ageSeconds: null, freshness: 'unknown' });
  assert.equal(report.versions.node, process.versions.node);
  assert.ok(!existsSync(join(home, '.gemini', 'antigravity')));
});
