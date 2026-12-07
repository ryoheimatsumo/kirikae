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
const colors = { a: '#f6c', b: '#6cf', c: '#9e6', d: '#fc9' };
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
  const openPinned = () => sw.evaluate(() => __kirikaeTest.openPinned());
  const openBookmarks = () => sw.evaluate(() => __kirikaeTest.openBookmarks());
  const overlay = (p) => p.evaluate(() => {
    const h = document.querySelector('kirikae-switcher');
    if (!h) return null;
    const cards = [...h.shadowRoot.querySelectorAll('.card')];
    return {
      n: cards.length,
      sel: cards.findIndex((c) => c.classList.contains('sel')),
      titles: cards.map((c) => c.querySelector('.title')?.textContent),
      dots: cards.map((c) => !!c.querySelector('.dot')),
      keys: cards.map((c) => c.querySelector('.key')?.textContent || null),
    };
  });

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
  await pa.evaluate(() => document.getElementById('m')?.remove());

  // 8) pinned tabs picker: strip order, stays open on Ctrl release, arrow + Enter, number key, toggle close
  await sw.evaluate(async (w) => {
    const tabs = await chrome.tabs.query({ windowId: w });
    const a = tabs.find((t) => t.title === 'Page A');
    const b = tabs.find((t) => t.title === 'Page B');
    if (a) await chrome.tabs.update(a.id, { pinned: true });
    if (b) await chrome.tabs.update(b.id, { pinned: true });
  }, mainWin);
  const pc = ctx.pages().find((p) => !p.isClosed() && p.url().endsWith('/c'));
  await pc.bringToFront(); await sleep(250);
  await pc.keyboard.down('Control'); await openPinned(); await sleep(250);
  await pc.keyboard.up('Control'); await sleep(200);
  const pinOv = await overlay(pc);
  check('8 pinned picker stays open with strip order & key badges', (await st())?.mode === 'picker' && (await st())?.kind === 'pinned' && pinOv?.n === 2 && pinOv?.titles[0] === 'Page A' && pinOv?.titles[1] === 'Page B' && pinOv?.keys[0] === '1' && pinOv?.keys[1] === '2', JSON.stringify(pinOv));
  await pc.keyboard.press('ArrowRight'); await sleep(150);
  check('8 arrow right moves selection', (await overlay(pc))?.sel === 1);
  await pc.keyboard.press('Enter'); await sleep(350);
  check('8 Enter switches to Page B', (await active()) === 'Page B', await active());

  // 8b) number key quick pick & toggle close
  await pc.bringToFront(); await sleep(250);
  await openPinned(); await sleep(250);
  await openPinned(); await sleep(200);
  check('8b pressing openPinned again toggles closed', !(await st()) && !(await overlay(pc)));
  await openPinned(); await sleep(250);
  await pc.keyboard.press('1'); await sleep(350);
  check('8b number key 1 jumps to Page A', (await active()) === 'Page A', await active());

  // 9) bookmarks bar picker: direct items only (skip folders), switches to open tab, opens new tab for unopened
  await sw.evaluate(async (baseUrl) => {
    const tree = await chrome.bookmarks.getTree();
    const bar = tree[0].children.find((n) => n.folderType === 'bookmarks-bar') || tree[0].children.find((n) => n.id === '1') || tree[0].children[0];
    await chrome.bookmarks.create({ parentId: bar.id, title: 'BM Open B', url: `${baseUrl}/b` });
    const folder = await chrome.bookmarks.create({ parentId: bar.id, title: 'Subfolder' });
    await chrome.bookmarks.create({ parentId: folder.id, title: 'Nested Hidden', url: `${baseUrl}/nested` });
    await chrome.bookmarks.create({ parentId: bar.id, title: 'BM New D', url: `${baseUrl}/d` });
  }, base);
  await pc.bringToFront(); await sleep(250);
  await openBookmarks(); await sleep(250);
  const bmOv = await overlay(pc);
  check('9 bookmark picker lists direct bar sites & marks open tab', (await st())?.kind === 'bookmarks' && bmOv?.n === 2 && bmOv?.titles[0] === 'BM Open B' && bmOv?.titles[1] === 'BM New D' && bmOv?.dots[0] === true && bmOv?.dots[1] === false, JSON.stringify(bmOv));
  const tabsBeforeBm = await sw.evaluate(async (w) => (await chrome.tabs.query({ windowId: w })).length, mainWin);
  await pc.keyboard.press('1'); await sleep(350);
  const tabsAfterOpenBm = await sw.evaluate(async (w) => (await chrome.tabs.query({ windowId: w })).length, mainWin);
  check('9 selecting already-open bookmark switches without new tab', (await active()) === 'Page B' && tabsAfterOpenBm === tabsBeforeBm, `${await active()} tabs=${tabsBeforeBm}->${tabsAfterOpenBm}`);
  await pc.bringToFront(); await sleep(250);
  await openBookmarks(); await sleep(250);
  await pc.keyboard.press('2'); await sleep(500);
  const tabsAfterNewBm = await sw.evaluate(async (w) => (await chrome.tabs.query({ windowId: w })).length, mainWin);
  check('9 selecting unopened bookmark creates new tab D', (await active()) === 'Page D' && tabsAfterNewBm === tabsBeforeBm + 1, `${await active()} tabs=${tabsBeforeBm}->${tabsAfterNewBm}`);

  // 10) restricted page fallback opens action popup (no extra browser window)
  await v.bringToFront(); await sleep(300);
  const winsBeforePopup = await sw.evaluate(async () => (await chrome.windows.getAll()).length);
  await openPinned();
  await sleep(400);
  const winsAfterPopup = await sw.evaluate(async () => (await chrome.windows.getAll()).length);
  const popupInfo = await sw.evaluate(async () => {
    const ctxs = chrome.runtime.getContexts ? await chrome.runtime.getContexts({ contextTypes: ['POPUP'] }) : [];
    return { st: __kirikaeTest.state(), popups: ctxs.map((c) => c.documentUrl) };
  });
  check('10 restricted page opens action popup without extra window', winsAfterPopup === winsBeforePopup && popupInfo.st?.mode === 'picker-popup' && popupInfo.popups.some((u) => u.endsWith('/picker.html')), JSON.stringify({ winsBeforePopup, winsAfterPopup, ...popupInfo }));
  await openPinned(); await sleep(300);
  const popupsAfterClose = await sw.evaluate(async () => (chrome.runtime.getContexts ? (await chrome.runtime.getContexts({ contextTypes: ['POPUP'] })).length : 0));
  check('10 pressing openPinned again closes popup', !(await st()) && popupsAfterClose === 0, `st=${JSON.stringify(await st())} popups=${popupsAfterClose}`);

  // 11) reloading host tab while picker is open clears stale cycle so next openPinned works immediately
  await pc.bringToFront(); await sleep(250);
  await openPinned(); await sleep(250);
  check('11 picker open before reload', (await st())?.mode === 'picker');
  await pc.reload({ waitUntil: 'load' }); await sleep(300);
  check('11 reload clears cycle', !(await st()), JSON.stringify(await st()));
  await openPinned(); await sleep(250);
  check('11 openPinned works immediately after reload', (await st())?.mode === 'picker' && (await overlay(pc))?.n === 2);
  await pc.keyboard.press('Escape'); await sleep(150);

  // 12) reinjecting content.js cleans up orphaned DOM overlays and prevents duplicate key events
  await pc.evaluate(() => { const ghost = document.createElement('kirikae-switcher'); ghost.id = 'ghost'; document.documentElement.appendChild(ghost); });
  await sw.evaluate(async (w) => {
    const [tab] = await chrome.tabs.query({ active: true, windowId: w });
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['ui.js', 'content.js'] });
  }, mainWin);
  await sleep(150);
  const ghostCount = await pc.evaluate(() => document.querySelectorAll('kirikae-switcher').length);
  check('12 reinjection removes orphaned overlay element', ghostCount === 0, `count=${ghostCount}`);
  await openPinned(); await sleep(250);
  await pc.keyboard.press('ArrowRight'); await sleep(150);
  check('12 single ArrowRight moves by 1 (no duplicate listeners)', (await overlay(pc))?.sel === 1, JSON.stringify(await overlay(pc)));
  await pc.keyboard.press('Escape'); await sleep(150);

  // 13) empty picker panel expands to fit empty message without horizontal clipping
  await sw.evaluate(async (w) => {
    for (const t of await chrome.tabs.query({ windowId: w, pinned: true })) {
      await chrome.tabs.update(t.id, { pinned: false });
    }
  }, mainWin);
  await openPinned(); await sleep(250);
  const emptyFit = await pc.evaluate(() => {
    const h = document.querySelector('kirikae-switcher');
    const p = h?.shadowRoot?.querySelector('.panel');
    const e = h?.shadowRoot?.querySelector('.empty');
    if (!p || !e) return null;
    const pr = p.getBoundingClientRect();
    const er = e.getBoundingClientRect();
    return { panelW: Math.round(pr.width), emptyW: Math.round(er.width), fits: er.right <= pr.right + 1 && p.scrollWidth <= p.clientWidth + 1 };
  });
  check('13 empty state fits inside panel without clipping', !!emptyFit?.fits, JSON.stringify(emptyFit));
  await pc.keyboard.press('Escape'); await sleep(150);

  // 14) Chrome 134+ dual bookmarks bar (empty local bar + populated synced account bar) & Other Bookmarks fallback
  const bmCases = await sw.evaluate(() => {
    const dual = __kirikaeTest.selectBookmarkNodes([{
      id: '0',
      children: [
        { id: '1', folderType: 'bookmarks-bar', syncing: false, children: [] },
        { id: '100', folderType: 'bookmarks-bar', syncing: true, children: [{ id: '101', title: 'Synced Site', url: 'https://synced.example/' }] },
      ],
    }]);
    const fallbackOther = __kirikaeTest.selectBookmarkNodes([{
      id: '0',
      children: [
        { id: '1', folderType: 'bookmarks-bar', syncing: false, children: [] },
        { id: '2', folderType: 'other', syncing: true, children: [{ id: '201', title: 'Other Site', url: 'https://other.example/' }] },
      ],
    }]);
    return { dual: dual.map((n) => n.title), fallbackOther: fallbackOther.map((n) => n.title) };
  });
  check('14 dual bookmarks-bar finds synced account bar & falls back to other bookmarks', bmCases.dual[0] === 'Synced Site' && bmCases.fallbackOther[0] === 'Other Site', JSON.stringify(bmCases));

  const d = await sw.evaluate(async () => (await chrome.storage.local.get('diag')).diag || []);
  check('diag log recorded', d.length >= 5, d.map((x) => x.path + (x.why ? ':' + x.why : '') + (x.ctrl ? ':' + x.ctrl : '')).join(', '));
} finally { await ctx.close(); server.close(); }
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
