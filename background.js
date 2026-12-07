// Kirikae — background service worker
// 最近使った順（tab.lastAccessed）にタブを並べ、一覧から切り替える。
// 固定タブ一覧・ブックマークバー一覧も、同じ一覧 UI で開きっぱなしピッカーとして表示できる。
// 一覧はページの上に重ねて表示する。重ねられないページ（新しいタブ、chrome://、PDF など）では、
// 通常切り替えは一覧を出さず時間で確定し、ピッカーは専用ポップアップウィンドウで表示する。
// 外部への通信は一切しない。サムネイルは chrome.storage.session（メモリ上のみ、ブラウザ終了で消える）に置く。

const MAX_ITEMS = 10;
const THUMB_WIDTH = 400;
const MAX_THUMBS = 60;
const DIRECT_COMMIT_MS = 600; // 一覧を出せないページ: 最後の押下からこの時間で確定
const TIMED_COMMIT_MS = 900; // Ctrl を離したことを検知できない状況: 最後の押下からこの時間で確定
const SAFETY_CANCEL_MS = 15000; // 何も起きないまま一覧が残り続けないようにする保険
const CAPTURE_MIN_INTERVAL_MS = 550; // captureVisibleTab は 1 秒あたり 2 回まで
const DIAG_MAX = 50;

// kind: 'mru' | 'pinned' | 'bookmarks'
// mode: 'overlay'（ページに重ねて表示、Ctrl の離しで確定）| 'overlay-timed'（同、時間で確定）
//       | 'direct'（一覧を出せないページ。時間で確定）
//       | 'picker'（ページに重ねて開きっぱなし）| 'picker-window'（一覧を出せないページ用のポップアップ）
let cycle = null;
let queue = Promise.resolve();
const enqueue = (fn) => {
  queue = queue.then(fn).catch((e) => console.warn('[kirikae]', e));
  return queue;
};

// ---------- 診断用の記録（URL は残さない。どの経路で動いたかだけ） ----------

async function diag(entry) {
  try {
    const { diag: list = [] } = await chrome.storage.local.get('diag');
    list.push({ t: new Date().toISOString(), ...entry });
    await chrome.storage.local.set({ diag: list.slice(-DIAG_MAX) });
  } catch (_) {}
}
const scheme = (url) => (String(url || '').match(/^([a-z-]+):/i) || [])[1] || '';

// ---------- コマンド ----------

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'cycle-forward') enqueue(() => step(1, tab));
  else if (command === 'cycle-backward') enqueue(() => step(-1, tab));
  else if (command === 'open-pinned') enqueue(() => openPicker('pinned', tab));
  else if (command === 'open-bookmarks') enqueue(() => openPicker('bookmarks', tab));
});

function belongsToCycle(tab) {
  return !!cycle && !!tab && tab.windowId === cycle.windowId && tab.id === cycle.hostTabId;
}

// ---------- MRU 切り替え ----------

async function step(dir, tab) {
  const origWinId = cycle && cycle.mode === 'picker-window' ? cycle.windowId : null;
  if (cycle && cycle.kind !== 'mru') endCycle(true);
  if (origWinId != null && (!tab || tab.windowId !== origWinId)) {
    [tab] = await chrome.tabs.query({ active: true, windowId: origWinId });
  }
  if (!tab || !tab.active) [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) return;
  if (cycle && !belongsToCycle(tab)) endCycle(true);

  if (cycle) {
    const n = cycle.items.length;
    cycle.index = (cycle.index + dir + n) % n;
    if (cycle.mode !== 'direct') sendHost({ type: 'ts-select', index: cycle.index });
    armTimers();
    return;
  }

  const tabs = await mruTabs(tab);
  if (tabs.length < 2) return;
  const items = buildItems(tabs);
  cycle = {
    kind: 'mru',
    windowId: tab.windowId,
    hostTabId: tab.id,
    popupWindowId: null,
    popupTabId: null,
    openingPopup: false,
    items,
    tabIds: items.map((it) => it.id),
    index: dir > 0 ? 1 : items.length - 1,
    mode: 'overlay',
    meta: null,
    timer: 0,
    safety: 0,
  };
  const c = cycle;
  const shown = await tryShow(tab, { type: 'ts-show', items, index: c.index });
  if (cycle !== c) return;
  if (shown.res && shown.res.released) {
    diag({ path: 'quick', scheme: scheme(tab.url), ctrl: shown.res.ctrl });
    await commit(); // すばやく 1 回押しただけ: 一覧を出さずに直前のタブへ
    return;
  }
  if (shown.res) {
    c.mode = shown.res.timed ? 'overlay-timed' : 'overlay';
    armTimers();
    sendThumbs(c, items); // 一覧はタイトルとアイコンで先に出し、サムネイルは後から送る
    diag({ path: c.mode, scheme: scheme(tab.url), ctrl: shown.res.ctrl, focused: shown.res.focused, via: shown.via });
    return;
  }
  // ページに重ねられない → 一覧は出さず、時間で確定する
  c.mode = 'direct';
  diag({ path: 'direct', scheme: scheme(tab.url), why: shown.why });
  armTimers();
}

// ---------- 固定タブ・ブックマークピッカー ----------

async function openPicker(kind, tab) {
  // 同じピッカーが開いているときに再度ショートカットを押したら閉じる（トグル）
  if (cycle && cycle.kind === kind) {
    endCycle(true);
    return;
  }
  const origWinId = cycle && cycle.mode === 'picker-window' ? cycle.windowId : null;
  if (cycle) endCycle(true);

  if (origWinId != null && (!tab || tab.windowId !== origWinId)) {
    [tab] = await chrome.tabs.query({ active: true, windowId: origWinId });
  }
  if (!tab || !tab.active) [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) return;

  const { items, index } = kind === 'pinned' ? await getPinnedItems(tab) : await getBookmarkItems(tab);
  const heading = chrome.i18n.getMessage(kind === 'pinned' ? 'headerPinned' : 'headerBookmarks') || kind;
  const emptyText = chrome.i18n.getMessage(kind === 'pinned' ? 'emptyPinned' : 'emptyBookmarks') || '';
  const hint = chrome.i18n.getMessage('hintPicker') || '';
  const meta = { items, index, heading, emptyText, hint, showKeys: true };

  cycle = {
    kind,
    windowId: tab.windowId,
    hostTabId: tab.id,
    popupWindowId: null,
    popupTabId: null,
    openingPopup: false,
    items,
    tabIds: items.map((it) => it.id),
    index,
    mode: 'picker',
    meta,
    timer: 0,
    safety: 0,
  };
  const c = cycle;
  const shown = await tryShow(tab, { type: 'ts-show', picker: true, ...meta });
  if (cycle !== c) return;
  if (shown.res) {
    sendThumbs(c, items);
    diag({ path: `picker-${kind}`, scheme: scheme(tab.url), via: shown.via });
    return;
  }
  await openPickerWindow(c, tab, shown.why);
}

async function openPickerWindow(c, tab, why) {
  c.mode = 'picker-window';
  c.openingPopup = true;
  try {
    const n = c.items.length;
    const cols = Math.max(1, Math.min(n || 1, 5));
    const rows = Math.max(1, Math.min(Math.ceil((n || 1) / cols), 4));
    const width = n ? cols * 220 + (cols - 1) * 12 + 48 : 380;
    const height = n ? rows * 195 + (rows - 1) * 12 + 110 : 180;
    let createOpts = {
      url: chrome.runtime.getURL('picker.html'),
      type: 'popup',
      width,
      height,
      focused: true,
    };
    try {
      const parent = await chrome.windows.get(c.windowId);
      if (parent && parent.width && parent.height) {
        createOpts.left = Math.max(0, Math.round((parent.left || 0) + (parent.width - width) / 2));
        createOpts.top = Math.max(0, Math.round((parent.top || 0) + (parent.height - height) / 2));
      }
    } catch (_) {}
    const win = await chrome.windows.create(createOpts);
    if (cycle !== c) {
      if (win && win.id != null) chrome.windows.remove(win.id).catch(() => {});
      return;
    }
    c.popupWindowId = win.id;
    if (!c.popupTabId && win.tabs && win.tabs[0]) c.popupTabId = win.tabs[0].id;
    c.openingPopup = false;
    diag({ path: `picker-window-${c.kind}`, scheme: scheme(tab.url), why });
    sendThumbs(c, c.items);
  } catch (_) {
    c.openingPopup = false;
    if (cycle === c) endCycle(false);
  }
}

async function mruTabs(active) {
  const tabs = await chrome.tabs.query({ windowId: active.windowId });
  const others = tabs
    .filter((t) => t.id !== active.id)
    .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  return [active, ...others].slice(0, MAX_ITEMS);
}

async function getPinnedItems(active) {
  const tabs = await chrome.tabs.query({ windowId: active.windowId, pinned: true });
  tabs.sort((a, b) => a.index - b.index);
  const items = buildItems(tabs);
  const activeIdx = tabs.findIndex((t) => t.id === active.id);
  return { items, index: activeIdx >= 0 ? activeIdx : 0 };
}

function normalizeUrl(raw) {
  if (!raw) return '';
  try {
    const u = new URL(raw);
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) u.pathname = u.pathname.slice(0, -1);
    return u.href;
  } catch (_) {
    return String(raw).replace(/\/$/, '');
  }
}

async function getBookmarkItems(active) {
  const tree = await chrome.bookmarks.getTree();
  const root = tree && tree[0];
  const bar =
    (root &&
      root.children &&
      (root.children.find((n) => n.folderType === 'bookmarks-bar') ||
        root.children.find((n) => n.id === '1') ||
        root.children[0])) ||
    null;
  const nodes = (bar && bar.children ? bar.children : []).filter((n) => n.url && !/^javascript:/i.test(n.url));

  const winTabs = await chrome.tabs.query({ windowId: active.windowId });
  const tabByUrl = new Map();
  for (const t of [...winTabs].sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))) {
    const key = normalizeUrl(t.url || t.pendingUrl || '');
    if (key && !tabByUrl.has(key)) tabByUrl.set(key, t);
  }

  const items = nodes.map((n) => {
    const matched = tabByUrl.get(normalizeUrl(n.url)) || null;
    return {
      id: matched ? matched.id : null,
      title: n.title || n.url,
      url: n.url,
      open: !!matched,
      thumb: '',
    };
  });
  const activeIdx = items.findIndex((it) => it.id === active.id);
  return { items, index: activeIdx >= 0 ? activeIdx : 0 };
}

function buildItems(tabs) {
  return tabs.map((t) => ({
    id: t.id,
    title: t.title || t.url || '',
    url: t.url || t.pendingUrl || '',
    thumb: '',
  }));
}

// サムネイルはメモリにも持っておき、休止明けで空のときだけ storage.session から読む
const thumbCache = new Map(); // tabId -> dataUrl

async function loadThumbs(items) {
  const ids = items.map((it) => it.id).filter((id) => id != null);
  const missing = ids.filter((id) => !thumbCache.has(id)).map((id) => `t:${id}`);
  if (missing.length) {
    const stored = await chrome.storage.session.get(missing);
    for (const [k, v] of Object.entries(stored)) if (v && v.dataUrl) thumbCache.set(Number(k.slice(2)), v.dataUrl);
  }
  return items.map((it) => (it.id != null ? thumbCache.get(it.id) || '' : ''));
}

async function sendThumbs(c, items) {
  const thumbs = await loadThumbs(items);
  if (cycle !== c || c.mode === 'direct') return;
  if (thumbs.some(Boolean)) {
    sendHost({ type: 'ts-thumbs', thumbs });
  }
}

function isInjectable(url) {
  return (
    /^(https?|file):/i.test(url || '') &&
    !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)\//i.test(url)
  );
}

async function tryShow(tab, msg) {
  if (!isInjectable(tab.url)) return { res: null, why: 'restricted-url' };
  try {
    const r = await chrome.tabs.sendMessage(tab.id, msg, { frameId: 0 });
    if (r && r.ok) return { res: r, via: 'message' };
  } catch (_) {
    /* content script がいない（インストール前から開いていたタブ等） */
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['ui.js', 'content.js'] });
    const r = await chrome.tabs.sendMessage(tab.id, msg, { frameId: 0 });
    if (r && r.ok) return { res: r, via: 'injected' };
  } catch (_) {
    /* PDF ビューアなど注入できないページ */
  }
  return { res: null, why: 'inject-failed' };
}

function armTimers() {
  if (!cycle || cycle.mode === 'picker' || cycle.mode === 'picker-window') return;
  clearTimeout(cycle.timer);
  clearTimeout(cycle.safety);
  if (cycle.mode === 'direct') cycle.timer = setTimeout(() => enqueue(() => commit()), DIRECT_COMMIT_MS);
  else if (cycle.mode === 'overlay-timed') cycle.timer = setTimeout(() => enqueue(() => commit()), TIMED_COMMIT_MS);
  cycle.safety = setTimeout(() => enqueue(() => endCycle(true)), SAFETY_CANCEL_MS);
}

async function commit(index) {
  if (!cycle) return;
  const c = cycle;
  if (!c.items.length) {
    endCycle(true);
    return;
  }
  if (Number.isInteger(index) && index >= 0 && index < c.items.length) c.index = index;
  const target = c.items[c.index];
  endCycle(true);
  if (!target) return;

  if (c.mode === 'picker-window') {
    chrome.windows.update(c.windowId, { focused: true }).catch(() => {});
  }

  if (c.kind === 'bookmarks') {
    try {
      const winTabs = await chrome.tabs.query({ windowId: c.windowId });
      const key = normalizeUrl(target.url);
      const matched = winTabs
        .filter((t) => normalizeUrl(t.url || t.pendingUrl || '') === key)
        .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
      if (matched) {
        if (matched.id !== c.hostTabId || c.mode === 'picker-window') {
          await chrome.tabs.update(matched.id, { active: true });
        }
        return;
      }
      await chrome.tabs.create({ url: target.url, windowId: c.windowId, active: true });
    } catch (_) {}
    return;
  }

  if (target.id == null || (target.id === c.hostTabId && c.mode !== 'picker-window')) return;
  try {
    await chrome.tabs.update(target.id, { active: true });
  } catch (_) {
    /* 一覧を出している間にタブが閉じられた */
  }
}

function endCycle(hide) {
  if (!cycle) return;
  clearTimeout(cycle.timer);
  clearTimeout(cycle.safety);
  const c = cycle;
  cycle = null;
  if (c.mode === 'picker-window') {
    if (hide && c.popupWindowId != null) {
      chrome.windows.remove(c.popupWindowId).catch(() => {});
    }
    return;
  }
  if (hide && c.mode !== 'direct') {
    chrome.tabs.sendMessage(c.hostTabId, { type: 'ts-hide' }, { frameId: 0 }).catch(() => {});
  }
}

function sendHost(msg) {
  if (!cycle) return;
  if (cycle.mode === 'picker-window') {
    if (cycle.popupTabId != null) chrome.tabs.sendMessage(cycle.popupTabId, msg).catch(() => {});
    return;
  }
  chrome.tabs.sendMessage(cycle.hostTabId, msg, { frameId: 0 }).catch(() => {});
}

function isCycleSender(sender) {
  if (!cycle || !sender.tab) return false;
  if (cycle.mode === 'picker-window') {
    return (
      sender.tab.id === cycle.popupTabId ||
      (cycle.popupWindowId != null && sender.tab.windowId === cycle.popupWindowId) ||
      cycle.openingPopup
    );
  }
  return cycle.mode !== 'direct' && sender.tab.id === cycle.hostTabId;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string' || !sender.tab) return;
  if (msg.type === 'ts-picker-ready') {
    if (cycle && cycle.mode === 'picker-window' && cycle.meta) {
      const c = cycle;
      c.popupTabId = sender.tab.id;
      if (c.popupWindowId == null) c.popupWindowId = sender.tab.windowId;
      loadThumbs(c.items)
        .then((thumbs) => {
          if (cycle !== c) sendResponse({ ok: false });
          else sendResponse({ ok: true, ...c.meta, thumbs });
        })
        .catch(() => sendResponse({ ok: true, ...c.meta, thumbs: [] }));
      return true;
    }
    sendResponse({ ok: false });
    return;
  }
  enqueue(async () => {
    if (!isCycleSender(sender)) return;
    if (msg.type === 'ts-commit') await commit(msg.index);
    else if (msg.type === 'ts-cancel') endCycle(cycle.mode === 'picker-window');
    else if (msg.type === 'ts-hover' && Number.isInteger(msg.index) && msg.index >= 0 && msg.index < cycle.items.length) {
      cycle.index = msg.index;
      armTimers();
    }
  });
});

// 表示中のタブの content script から 20 秒おきに届く信号。受け取るだけで service worker の休止が先延ばしになる
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'ts-keepalive') port.onMessage.addListener(() => {});
});

// ---------- タブ・ウィンドウのイベント ----------

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  if (cycle && windowId === cycle.windowId && tabId !== cycle.hostTabId) enqueue(() => endCycle(true));
  scheduleCapture(windowId, tabId, 450);
});

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status === 'complete' && tab.active) scheduleCapture(tab.windowId, tabId, 300);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  thumbCache.delete(tabId);
  chrome.storage.session.remove(`t:${tabId}`).catch(() => {});
  if (cycle && cycle.kind !== 'bookmarks' && cycle.tabIds.includes(tabId)) enqueue(() => endCycle(true));
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  if (cycle && !cycle.openingPopup) {
    if (cycle.mode === 'picker-window') {
      if (windowId !== cycle.popupWindowId) enqueue(() => endCycle(true));
    } else if (windowId !== cycle.windowId) {
      enqueue(() => endCycle(true));
    }
  }
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  chrome.tabs
    .query({ active: true, windowId })
    .then(([t]) => t && scheduleCapture(windowId, t.id, 300))
    .catch(() => {});
});

chrome.windows.onRemoved.addListener((windowId) => {
  if (cycle && cycle.mode === 'picker-window' && windowId === cycle.popupWindowId) {
    enqueue(() => endCycle(false));
  }
});

// インストール・更新時、すでに開いているタブにも content script を入れておく
// （入れておかないと、そのタブでは Ctrl を押しているかどうかがわからない）
chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({});
  for (const t of tabs) {
    if (t.discarded || !isInjectable(t.url)) continue;
    chrome.scripting
      .executeScript({ target: { tabId: t.id, allFrames: true }, files: ['ui.js', 'content.js'] })
      .catch(() => {});
  }
});

// ---------- サムネイル ----------

const captureTimers = new Map(); // windowId -> timeout id
let lastCaptureAt = 0;

function scheduleCapture(windowId, tabId, delay) {
  clearTimeout(captureTimers.get(windowId));
  captureTimers.set(windowId, setTimeout(() => capture(windowId, tabId), delay));
}

async function capture(windowId, tabId) {
  if (cycle) return; // 一覧を表示中は撮らない（一覧が写り込むため）
  const wait = CAPTURE_MIN_INTERVAL_MS - (Date.now() - lastCaptureAt);
  if (wait > 0) {
    scheduleCapture(windowId, tabId, wait);
    return;
  }
  try {
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    if (!tab || tab.id !== tabId || !isInjectable(tab.url)) return;
    lastCaptureAt = Date.now();
    const raw = await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 70 });
    if (cycle) return;
    const dataUrl = await downscale(raw, THUMB_WIDTH);
    thumbCache.set(tabId, dataUrl);
    await chrome.storage.session.set({ [`t:${tabId}`]: { dataUrl, at: Date.now() } });
    await pruneThumbs();
  } catch (_) {
    /* ウィンドウが見えていない・撮影できないページ */
  }
}

async function downscale(dataUrl, width) {
  const blob = await (await fetch(dataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, width / bmp.width);
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.72 });
  const bytes = new Uint8Array(await out.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return 'data:image/jpeg;base64,' + btoa(bin);
}

async function pruneThumbs() {
  const keys = (await chrome.storage.session.getKeys()).filter((k) => k.startsWith('t:'));
  if (keys.length <= MAX_THUMBS) return;
  const all = await chrome.storage.session.get(keys);
  const open = new Set((await chrome.tabs.query({})).map((t) => `t:${t.id}`));
  const byAge = keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0));
  let excess = keys.length - MAX_THUMBS;
  const remove = byAge.filter((k) => !open.has(k)).slice(0, excess);
  excess -= remove.length;
  if (excess > 0) remove.push(...byAge.filter((k) => open.has(k)).slice(0, excess));
  for (const k of remove) thumbCache.delete(Number(k.slice(2)));
  await chrome.storage.session.remove(remove);
}

// 自動テスト用（Playwright から service worker 経由で呼ぶ）
globalThis.__kirikaeTest = {
  step: (dir) => enqueue(() => step(dir)),
  openPinned: () => enqueue(() => openPicker('pinned')),
  openBookmarks: () => enqueue(() => openPicker('bookmarks')),
  state: () => cycle && { mode: cycle.mode, kind: cycle.kind, index: cycle.index },
};
