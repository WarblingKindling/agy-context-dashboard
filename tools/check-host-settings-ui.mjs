// Browser E2E verification for Antigrative Dashboard settings integrated
// into Antigravity's main left sidebar below Customizations,
// syncing live with the inline status bar without disturbing native workspace nodes.
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const extract = s => s.slice(s.indexOf('module.exports = ') + 17).trim().replace(/;$/, '');
const sources = await Promise.all([
  'compat/i18n.cjs',
  'compat/theme.cjs',
  'compat/inline-widget.cjs',
  'compat/usage-ui.cjs',
  'compat/host-i18n.cjs',
  'compat/host-settings.cjs',
].map(p => readFile(join(repo, p), 'utf8')));
const dict = JSON.parse(await readFile(join(repo, 'compat', 'host-i18n-dict.json'), 'utf8'));

const cid = '11111111-1111-1111-1111-111111111111';
let prefs = { language: 'zh-CN', languageGuideDismissed: true, revision: 1 };
const snapshot = () => ({
  connection: 'live',
  serverTime: new Date().toISOString(),
  quotaUpdatedAt: new Date().toISOString(),
  preferences: prefs,
  groups: [{ id: 'gemini', name: 'Gemini', windows: { '5h': { available: true, remaining: 0.74 }, weekly: { available: true, remaining: 0.89 } } }],
  speed: {
    conversationId: cid,
    rounds: 18,
    steps: 76,
    tps: 120.5,
    e2eTps: 80.2,
    latestTps: 125.4,
    peakTps: 150.0,
    measuredRequests: 12,
    requests: 12,
    model: 'Gemini 4 Hydrogen (High)',
    counts: { output: 2400, responseOutput: 1800, thinkingOutput: 600 },
    cache: { hitRate: 0.85, totalTokens: 1200000, readTokens: 1020000, missTokens: 180000, outputTokens: 2400, measuredRequests: 12 },
    context: { usedTokens: 343000, maxTokens: 512000, usedFraction: 343000 / 512000, remainingFraction: 169000 / 512000, model: 'Gemini 4 Hydrogen (High)' },
  },
});

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#ffffff;color:#202631;font:13px sans-serif;padding:24px}
[data-testid="sidebar-split"]{display:flex;width:960px;height:520px;border:1px solid #d0d7de;border-radius:12px;overflow:hidden;margin:0 auto 24px;background:#fff}
[role="navigation"]{width:230px;padding:12px;border-right:1px solid #e5e7eb;display:flex;flex-direction:column;gap:8px;box-sizing:border-box}
[data-testid="sidebar-navigation-items"]{display:flex;flex-direction:column;gap:6px}
[data-testid="sidebar-navigation-items"] a,[data-testid="sidebar-navigation-items"] button{display:flex;align-items:center;text-align:left;padding:6px 8px;height:32px;border:0;border-radius:8px;background:transparent;color:inherit;text-decoration:none;font:inherit;cursor:pointer;box-sizing:border-box}
.split-resizer{width:1px;flex-shrink:0}
.workspace-content{flex:1;min-width:0;overflow:auto;padding:20px}
.rounded-composer{max-width:820px;margin:0 auto;background:#f6f7f9;padding:12px;border-radius:18px}
.editor{height:36px}.actions{display:flex;align-items:center;gap:6px}.left{display:flex;flex:1;min-width:0;gap:6px}.right{display:flex;gap:5px}button{background:transparent;border:0;color:inherit;height:28px}
</style></head><body>
<div data-testid="sidebar-split">
  <div class="split-first-pane">
    <div role="navigation">
      <div class="px-2">
        <div data-testid="sidebar-navigation-items">
          <button type="button">New Conversation</button>
          <a href="/automations" onclick="event.preventDefault()">Automations</a>
          <a href="/customizations" onclick="event.preventDefault()">Customizations</a>
        </div>
      </div>
      <div class="conversations-list">
        <button type="button" data-testid="conversation-row-sidebar">Recent Conversation</button>
      </div>
    </div>
  </div>
  <div class="split-resizer"><div class="resizer-handle"></div></div>
  <div class="workspace-content">
    <div id="native-workspace-pane"><h2>Workspace</h2><p>Native host controls stay mounted.</p></div>
  </div>
</div>
<div class="rounded-composer"><div class="editor" contenteditable="true" role="combobox" aria-label="Message input"></div><div class="actions"><div class="left"><button aria-label="Add context">＋</button><button data-testid="model-selector-trigger">Gemini 4 Hydrogen (High)</button></div><div class="right"><button aria-label="Record voice memo">♩</button><button aria-label="Send message">➜</button></div></div></div>
<script>
history.replaceState({}, '', '/c/${cid}');
window.agPulseHost = {
  getMetrics: async () => await (await fetch('/api/metrics')).json(),
  getPreferences: async () => await (await fetch('/api/preferences')).json(),
  setPreferences: async input => await (await fetch('/api/preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })).json(),
  getHostI18nOverrides: async () => ({ overrides: {} }),
};
window.__agPulseVersion = '1.0.3';
window.__agPulseHostI18nDict = ${JSON.stringify(dict)};
window.__agPulseHostI18nFactory = (${extract(sources[4])});
window.__agPulseHostSettingsFactory = (${extract(sources[5])});
window.__agPulseI18nFactory = (${extract(sources[0])});
window.__agPulseThemeFactory = (${extract(sources[1])});
window.__agPulseUsageFactory = (${extract(sources[3])});
(${extract(sources[2])})();
</script></body></html>`;

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/metrics') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(snapshot())); return; }
  if (url.pathname === '/api/preferences') {
    if (req.method === 'POST') { let b = ''; for await (const c of req) b += c; prefs = { ...prefs, ...JSON.parse(b), revision: prefs.revision + 1 }; }
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(prefs)); return;
  }
  res.setHeader('Content-Type', 'text/html;charset=utf-8');
  // Chromium has no Antigravity protocol handler. Exercise the real iframe
  // attributes without opening an external application during this UI test.
  res.setHeader('Content-Security-Policy', "frame-src 'none'");
  res.end(html);
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || (process.platform === 'linux'
  ? ['/usr/bin/chromium', '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome'].find(existsSync)
  : undefined);
const browser = await chromium.launch(executablePath ? { executablePath, headless: true }
  : process.platform === 'win32' && !process.env.CI ? { channel: 'msedge', headless: true } : { headless: true });
const errors = [];

try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 840 } });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + '/');

  const bar = page.locator('#ag-pulse-status-bar');
  await bar.waitFor();
  await bar.locator('[data-card=context]').waitFor({ state: 'visible' });

  const navBtn = page.locator('[data-testid="sidebar-nav-item-antigravity-pulse"]');
  await navBtn.waitFor({ state: 'visible' });
  // An unrelated renderer has no eligible host-granted frame. Neither an
  // obsolete global nor a lookalike frame should enable the dashboard tab.
  await page.evaluate(() => {
    window.__agPulsePanelUrl = 'plugin://antigravity-pulse--panel-51975/?token=obsolete-fixture';
    const frame = document.createElement('iframe');
    frame.id = 'native-panel-fixture';
    frame.hidden = true;
    frame.src = 'plugin://antigravity-pulse--panel-51975.invalid/?token=fixture';
    document.body.appendChild(frame);
  });
  await navBtn.click();
  const hostPanel = page.locator('[data-ag-pulse-settings-panel="true"]');
  await hostPanel.waitFor({ state: 'visible' });
  assert.equal(await hostPanel.locator('[data-workspace-tab="dashboard"]').isVisible(), false);
  assert.equal(await hostPanel.locator('[data-ag-pulse-dashboard-frame]').getAttribute('src'), null);
  await page.locator('[data-testid="conversation-row-sidebar"]').click();
  await hostPanel.waitFor({ state: 'hidden' });
  await page.evaluate(() => {
    document.querySelector('#native-panel-fixture').src = 'plugin://antigravity-pulse--panel-51975/?token=native-fixture';
  });
  assert.equal(await navBtn.locator('.ag-pulse-sidebar-nav-label').textContent(), 'AGY 仪表盘');
  assert.equal(await page.evaluate(() => {
    const group = document.querySelector('[data-testid="sidebar-navigation-items"]');
    const children = [...group.children];
    const custIdx = children.findIndex(el => el.matches('a[href="/customizations"]'));
    const pulseIdx = children.findIndex(el => el.matches('[data-testid="sidebar-nav-item-antigravity-pulse"]'));
    return custIdx >= 0 && pulseIdx === custIdx + 1;
  }), true);
  assert.equal(await page.locator('#native-workspace-pane').isVisible(), true);

  // Open Antigrative Dashboard from left sidebar -> defaults to unified Dashboard tab
  await navBtn.click();
  const panel = page.locator('[data-ag-pulse-settings-panel="true"]');
  await panel.waitFor({ state: 'visible' });
  const panelBox = await panel.boundingBox();
  assert.ok(panelBox && panelBox.width > 400 && panelBox.height > 300, 'settings panel must mount in main workspace pane, not 1px resizer');
  assert.equal(await navBtn.getAttribute('data-active'), 'true');
  assert.equal(await page.locator('#native-workspace-pane').isVisible(), false);
  assert.equal(await page.locator('#native-workspace-pane').count(), 1);

  const dashTab = panel.locator('[data-workspace-tab="dashboard"]');
  const settingsTab = panel.locator('[data-workspace-tab="settings"]');
  const dashFrame = panel.locator('[data-ag-pulse-dashboard-frame="true"]');
  await dashFrame.waitFor({ state: 'visible' });
  const frameBox = await dashFrame.boundingBox();
  assert.ok(frameBox && frameBox.width > 400 && frameBox.height > 300, 'embedded dashboard iframe must fill workspace pane');
  assert.equal(await dashTab.getAttribute('aria-selected'), 'true');
  assert.ok((await dashFrame.getAttribute('src') || '').includes(`conversationId=${cid}`));
  assert.equal(new URL(await dashFrame.getAttribute('src')).searchParams.get('token'), 'native-fixture');

  // The active dashboard must follow native grants without reopening the panel.
  const nativeFrame = page.locator('#native-panel-fixture');
  await nativeFrame.evaluate(el => { el.src = el.src.replace('native-fixture', 'rotated-fixture'); });
  await panel.locator('[data-ag-pulse-dashboard-frame][src*="token=rotated-fixture"]').waitFor({ state: 'visible' });
  await nativeFrame.evaluate(el => el.removeAttribute('src'));
  await dashTab.waitFor({ state: 'hidden' });
  assert.equal(await dashFrame.getAttribute('src'), null);
  await nativeFrame.evaluate(el => { el.src = 'plugin://antigravity-pulse--panel-51975/?token=native-fixture'; });
  await dashTab.waitFor({ state: 'visible' });

  // Switch to Settings tab inside unified workspace
  await settingsTab.click();
  assert.equal(await settingsTab.getAttribute('aria-selected'), 'true');
  assert.equal(await dashFrame.isVisible(), false);

  // Toggle sidebarDashboard -> false and back to true
  await panel.locator('[data-sidebar-dashboard-choice="false"]').click();
  assert.equal(prefs.sidebarDashboard, false);
  assert.equal(await dashTab.isVisible(), false);
  await panel.locator('[data-sidebar-dashboard-choice="true"]').click();
  assert.equal(prefs.sidebarDashboard, true);
  assert.equal(await dashTab.isVisible(), true);

  // Toggle themeMode -> dark, syncs to both settings panel and inline bar
  await panel.locator('[data-theme-mode-choice="dark"]').click();
  await page.waitForFunction(() => document.getElementById('ag-pulse-status-bar')?.getAttribute('data-pulse-theme') === 'dark');
  assert.equal(prefs.themeMode, 'dark');

  // Set speed bar color -> #7c3aed, syncs to inline bar CSS variable
  await panel.locator('[data-bar-color-slot="speed"][data-bar-color-preset="#7c3aed"]').click();
  await page.waitForFunction(() => getComputedStyle(document.getElementById('ag-pulse-status-bar')).getPropertyValue('--pulse-bar-speed') !== '');
  assert.equal(prefs.barColors?.speed, '#7c3aed');

  // Toggle host UI localization -> true
  await panel.locator('[data-host-i18n-choice="true"]').click();
  assert.equal(prefs.hostUiLocalization, true);
  assert.equal(await navBtn.locator('.ag-pulse-sidebar-nav-label').textContent(), 'AGY 仪表盘');

  // Hide speed chip from sidebar settings -> inline bar hides speed chip
  await panel.locator('[data-bar-switch="speed"]').click();
  await page.waitForFunction(() => document.getElementById('ag-pulse-status-bar')?.shadowRoot?.querySelector('[data-card="speed"]')?.hidden === true);
  assert.deepEqual(prefs.barHidden, ['speed']);

  assert.equal(await panel.locator('.hs-title').textContent(), 'Antigravity Dashboard 设置');
  assert.equal(await panel.locator('.hs-row-title', { hasText: '仪表盘语言' }).count(), 1);
  await panel.locator('[data-language-choice="en"]').click();
  await page.waitForFunction(() => document.querySelector('[data-ag-pulse-settings-panel="true"]')?.getAttribute('lang') === 'en');
  assert.equal(prefs.language, 'en');
  assert.equal(await navBtn.locator('.ag-pulse-sidebar-nav-label').textContent(), 'AGY Dashboard');
  assert.equal(await panel.locator('.hs-title').textContent(), 'Antigravity Dashboard Settings');
  assert.equal(await panel.locator('.hs-row-title', { hasText: 'Dashboard language' }).count(), 1);

  // Switch back to Customizations link -> native workspace restores cleanly, our panel hides
  await page.locator('a[href="/customizations"]').click();
  assert.equal(await page.locator('#native-workspace-pane').isVisible(), true);
  assert.equal(await panel.isVisible(), false);
  assert.equal(await navBtn.getAttribute('data-active'), null);

  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ hostSettingsUi: true, themeSync: true, colorSync: true, hostI18nSync: true, chipToggle: true, tabSwitchClean: true, pageErrors: [] }));
} finally {
  await browser.close();
  server.closeAllConnections?.();
  await new Promise(r => server.close(r));
}
