// End-to-end tests for Kirikae. Loads the extension into Playwright's Chromium (headless)
// and drives the switcher through the service worker test hook.
// Usage: npm install && npx playwright install chromium && npm test
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
const colors = { a: '#f6c', b: '#6cf', c: '#9e6' };
const server = http.createServer((req, res) => {
  const k = (req.url.match(/\/(\w)/) || [])[1] || 'a';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><title>Page ${k.toUpperCase()}</title><body style="background:${colors[k]}"><h1>Page ${k.toUpperCase()}</h1><iframe id="sd" srcdoc="<textarea id=t></textarea>"></iframe></body>`);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'kirikae-test-')), {
  channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});
try {
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const first = ctx.pages()[0] || (await ctx.newPage());
  await first.goto(`${base}/a`);
  const pages = { a: first };
  const mainWin = await sw.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].windowId);
  const openTab = async (url) => { const p = ctx.waitForEvent('page'); await sw.evaluate(async ([u, w]) => { await chrome.tabs.create({ url: u, windowId: w, active: true }); }, [url, mainWin]); const pg = await p; await pg.waitForLoadState('load').catch(() => {}); await sleep(800); return pg; };
  pages.b = await openTab(`${base}/b`);
  pages.c = await openTab(`${base}/c`);
  const active = () => sw.evaluate(async (w) => (await chrome.tabs.query({ active: true, windowId: w }))[0]?.title, mainWin);
  const st = () => sw.evaluate(() => __kirikaeTest.state());
  const step = (d) => sw.evaluate((d) => __kirikaeTest.step(d), d);
  const overlay = (p) => p.evaluate(() => { const h = document.querySelector('kirikae-switcher'); if (!h) return null; const cards = [...h.shadowRoot.querySelectorAll('.card')]; return { n: cards.length, sel: cards.findIndex((c) => c.classList.contains('sel')) }; });

  // 1) hold, press twice, release
  await pages.c.bringToFront(); await pages.c.keyboard.down('Control'); await step(1); await sleep(250);
  check('1 overlay (held) shown', (await st())?.mode === 'overlay' && (await overlay(pages.c))?.sel === 1, JSON.stringify(await st()));
  await step(1); await sleep(120);
  check('1 second press moves', (await overlay(pages.c))?.sel === 2);
  await pages.c.keyboard.up('Control'); await sleep(400);
  check('1 release → A', (await active()) === 'Page A', await active());

  // 2) quick tap
  await pages.a.bringToFront(); await sleep(200);
  await pages.a.keyboard.down('Control'); await pages.a.keyboard.up('Control'); await step(1); await sleep(400);
  check('2 quick tap → C', (await active()) === 'Page C', await active());

  // 3) srcdoc iframe focused: Ctrl forwarded from about:srcdoc frame
  await pages.c.bringToFront(); await sleep(200);
  const sd = pages.c.frames().find((f) => f.url().startsWith('about:srcdoc'));
  await sd.focus('#t');
  await pages.c.keyboard.down('Control'); await sleep(80); await step(1); await sleep(250);
  check('3 srcdoc focus → held overlay (not quick)', (await st())?.mode === 'overlay' && !!(await overlay(pages.c)), JSON.stringify(await st()));
  await pages.c.keyboard.up('Control'); await sleep(400);
  check('3 release in srcdoc → A', (await active()) === 'Page A', await active());

  // 4) stale Ctrl record → timed overlay, commit after idle
  await pages.a.bringToFront(); await sleep(200);
  await pages.a.keyboard.down('Control'); await pages.a.keyboard.up('Control');
  await sleep(1700);
  await step(1); await sleep(250);
  check('4 stale state → timed overlay shown', (await st())?.mode === 'overlay-timed' && !!(await overlay(pages.a)), JSON.stringify(await st()));
  await sleep(1000);
  check('4 timed commit → C', (await active()) === 'Page C', await active());

  // 5) restricted page → no overlay, no extra window; direct switch after idle
  const v = await openTab('chrome://version');
  check('5 on chrome://version', /version|バージョン/i.test((await active()) || ''), await active());
  const pagesBefore = ctx.pages().length;
  await step(1); await sleep(150);
  check('5 direct mode, no new window', (await st())?.mode === 'direct' && ctx.pages().length === pagesBefore, JSON.stringify(await st()));
  await sleep(700);
  check('5 direct commit → C', (await active()) === 'Page C', await active());

  // 6) direct mode: two quick presses go two back
  await v.bringToFront(); await sleep(400);
  await step(1); await sleep(100); await step(1); await sleep(800);
  const winCount = await sw.evaluate(async () => (await chrome.windows.getAll()).length);
  check('6 two presses → MRU index 2 (not C), single window', (await active()) !== 'Page C' && (await active()) !== v.title && winCount === 1, `${await active()} windows=${winCount}`);

  // 7) page has an open modal <dialog> → overlay must be on top (top layer)
  const pa = ctx.pages().find((p) => !p.isClosed() && p.url().endsWith('/a'));
  await pa.bringToFront(); await sleep(300);
  await pa.evaluate(() => { const d = document.createElement('dialog'); d.id = 'm'; d.textContent = 'modal'; d.style.cssText = 'width:90vw;height:90vh'; document.body.appendChild(d); d.showModal(); });
  await pa.keyboard.down('Control'); await step(1); await sleep(250);
  const topInfo = await pa.evaluate(() => { const h = document.querySelector('kirikae-switcher'); const at = document.elementFromPoint(innerWidth / 2, innerHeight / 2); return { open: !!h && h.matches(':popover-open'), onTop: at === h }; });
  check('7 overlay is in top layer while modal dialog open', topInfo.open, JSON.stringify(topInfo));
  await pa.keyboard.press('Escape'); await pa.keyboard.up('Control'); await sleep(200);

  const d = await sw.evaluate(async () => (await chrome.storage.local.get('diag')).diag || []);
  check('diag log recorded', d.length >= 5, d.map((x) => x.path + (x.why ? ':' + x.why : '') + (x.ctrl ? ':' + x.ctrl : '')).join(', '));
} finally { await ctx.close(); server.close(); }
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
