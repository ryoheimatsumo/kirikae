// Kirikae — background service worker
// 最近使った順（tab.lastAccessed）にタブを並べ、一覧から切り替える。
// 固定タブ一覧・ブックマークバー一覧も、同じ一覧 UI で開きっぱなしピッカーとして表示できる。
// 一覧はページの上に重ねて表示する。重ねられないページ（新しいタブ、chrome://、PDF など）では、
// 通常切り替えは一覧を出さず時間で確定し、ピッカーはツールバーのアクションポップアップで表示する（別ウィンドウは開かない）。
// 外部への通信は一切しない。サムネイルは chrome.storage.session（メモリ上のみ、ブラウザ終了で消える）に置く。

const MAX_ITEMS = 10;
const MAX_FALLBACK_BOOKMARKS = 50;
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
//       | 'picker'（ページに重ねて開きっぱなし）| 'picker-popup'（制限ページ用のアクションポップアップ）
let cycle = null;
let activePopupPort = null;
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
  if (cycle && cycle.kind !== 'mru') endCycle(true);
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
    popupPort: null,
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

async function buildPickerCycle(kind, tab) {
  const { items, index } = kind === 'pinned' ? await getPinnedItems(tab) : await getBookmarkItems(tab);
  const heading = chrome.i18n.getMessage(kind === 'pinned' ? 'headerPinned' : 'headerBookmarks') || kind;
  const emptyText = chrome.i18n.getMessage(kind === 'pinned' ? 'emptyPinned' : 'emptyBookmarks') || '';
  const hint = chrome.i18n.getMessage('hintPicker') || '';
  const meta = { items, index, heading, emptyText, hint, showKeys: true };
  return {
    kind,
    windowId: tab.windowId,
    hostTabId: tab.id,
    popupPort: null,
    items,
    tabIds: items.map((it) => it.id),
    index,
    mode: 'picker',
    meta,
    timer: 0,
    safety: 0,
  };
}

async function openPicker(kind, tab) {
  if (!tab || !tab.active) [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) return;

  // 同じピッカーがこのタブ・ウィンドウで実際に開いているときだけトグルで閉じる
  if (cycle && cycle.kind === kind) {
    const sameOverlay = cycle.mode === 'picker' && belongsToCycle(tab);
    const samePopup = cycle.mode === 'picker-popup' && cycle.windowId === tab.windowId && !!cycle.popupPort;
    if (sameOverlay || samePopup) {
      endCycle(true);
      return;
    }
  }
  if (cycle) endCycle(true);

  cycle = await buildPickerCycle(kind, tab);
  const c = cycle;
  const shown = await tryShow(tab, { type: 'ts-show', picker: true, ...c.meta });
  if (cycle !== c) return;
  if (shown.res) {
    sendThumbs(c, c.items);
    diag({ path: `picker-${kind}`, scheme: scheme(tab.url), via: shown.via });
    return;
  }
  // ページに重ねられないページでは、別ウィンドウではなく拡張機能のポップアップを開く
  await openPickerPopup(c, tab, shown.why);
}

async function openPickerPopup(c, tab, why) {
  c.mode = 'picker-popup';
  try {
    await chrome.action.openPopup({ windowId: c.windowId });
    if (cycle !== c) return;
    diag({ path: `picker-popup-${c.kind}`, scheme: scheme(tab.url), why });
  } catch (e) {
    diag({ path: `picker-popup-failed-${c.kind}`, scheme: scheme(tab.url), why, err: String((e && e.message) || e) });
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

function collectBookmarkUrls(nodes, limit, out = []) {
  for (const n of nodes || []) {
    if (out.length >= limit) break;
    if (n.url && !/^javascript:/i.test(n.url)) out.push(n);
    else if (n.children) collectBookmarkUrls(n.children, limit, out);
  }
  return out;
}

function selectBookmarkNodes(tree) {
  const root = tree && tree[0];
  const top = (root && root.children) || [];
  // Chrome 134+ ではローカル用と Google アカウント同期用の 2 つの bookmarks-bar が存在しうるため、すべて読む
  const bars = top
    .filter((n) => n.folderType === 'bookmarks-bar' || n.id === '1')
    .sort((a, b) => Number(!!b.syncing) - Number(!!a.syncing));
  let nodes = bars.flatMap((bar) => (bar.children || []).filter((n) => n.url && !/^javascript:/i.test(n.url)));
  // ブックマークバー直下が 0 件なら、バー内フォルダ → その他のブックマーク（⌘+D の既定保存先）へフォールバック
  if (!nodes.length) nodes = collectBookmarkUrls(bars, MAX_FALLBACK_BOOKMARKS);
  if (!nodes.length) {
    const others = top
      .filter((n) => n.folderType !== 'bookmarks-bar' && n.id !== '1')
      .sort((a, b) => Number(!!b.syncing) - Number(!!a.syncing));
    nodes = collectBookmarkUrls(others, MAX_FALLBACK_BOOKMARKS);
  }
  return nodes;
}

async function getBookmarkItems(active) {
  const tree = await chrome.bookmarks.getTree();
  const nodes = selectBookmarkNodes(tree);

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

async function injectTab(tabId) {
  for (const target of [{ tabId, allFrames: true }, { tabId, frameIds: [0] }]) {
    try {
      await chrome.scripting.executeScript({ target, files: ['ui.js', 'content.js'] });
      return true;
    } catch (_) {
      /* 一部サブフレームや PDF ビューアなど注入できないページ */
    }
  }
  return false;
}

async function tryShow(tab, msg) {
  if (!isInjectable(tab.url)) return { res: null, why: 'restricted-url' };
  try {
    const r = await chrome.tabs.sendMessage(tab.id, msg, { frameId: 0 });
    if (r && r.ok) return { res: r, via: 'message' };
  } catch (_) {
    /* content script がいない（インストール前から開いていたタブ等） */
  }
  if (await injectTab(tab.id)) {
    try {
      const r = await chrome.tabs.sendMessage(tab.id, msg, { frameId: 0 });
      if (r && r.ok) return { res: r, via: 'injected' };
    } catch (_) {}
  }
  return { res: null, why: 'inject-failed' };
}

function armTimers() {
  if (!cycle || cycle.mode === 'picker' || cycle.mode === 'picker-popup') return;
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

  if (c.kind === 'bookmarks') {
    try {
      const winTabs = await chrome.tabs.query({ windowId: c.windowId });
      const key = normalizeUrl(target.url);
      const matched = winTabs
        .filter((t) => normalizeUrl(t.url || t.pendingUrl || '') === key)
        .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
      if (matched) {
        if (matched.id !== c.hostTabId) await chrome.tabs.update(matched.id, { active: true });
        return;
      }
      await chrome.tabs.create({ url: target.url, windowId: c.windowId, active: true });
    } catch (_) {}
    return;
  }

  if (target.id == null || target.id === c.hostTabId) return;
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
  if (c.mode === 'picker-popup') {
    if (hide) {
      if (c.popupPort) {
        try {
          c.popupPort.postMessage({ type: 'ts-hide' });
        } catch (_) {}
      }
      chrome.runtime.sendMessage({ type: 'ts-hide' }).catch(() => {});
    }
    return;
  }
  if (hide && c.mode !== 'direct') {
    chrome.tabs.sendMessage(c.hostTabId, { type: 'ts-hide' }, { frameId: 0 }).catch(() => {});
  }
}

function sendHost(msg) {
  if (!cycle) return;
  if (cycle.mode === 'picker-popup') {
    chrome.runtime.sendMessage(msg).catch(() => {});
    return;
  }
  chrome.tabs.sendMessage(cycle.hostTabId, msg, { frameId: 0 }).catch(() => {});
}

const isPickerPopupSender = (sender) =>
  !!sender && sender.id === chrome.runtime.id && !sender.tab && sender.url === chrome.runtime.getURL('picker.html');

function isCycleSender(sender) {
  if (!cycle) return false;
  if (cycle.mode === 'picker-popup') return isPickerPopupSender(sender);
  return cycle.mode !== 'direct' && !!sender.tab && sender.tab.id === cycle.hostTabId;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return;
  if (msg.type === 'ts-picker-ready' && isPickerPopupSender(sender)) {
    (async () => {
      if (!cycle || cycle.mode !== 'picker-popup' || !cycle.meta) {
        // ツールバーアイコンを直接クリックして開いた場合は固定タブ一覧を出す
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (!tab) return { ok: false };
        if (cycle) endCycle(true);
        cycle = await buildPickerCycle('pinned', tab);
        cycle.mode = 'picker-popup';
        cycle.popupPort = activePopupPort;
      }
      const c = cycle;
      const thumbs = await loadThumbs(c.items).catch(() => []);
      if (cycle !== c) return { ok: false };
      return { ok: true, ...c.meta, thumbs };
    })()
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (!sender.tab && !isPickerPopupSender(sender)) return;
  if (isPickerPopupSender(sender) && (msg.type === 'ts-commit' || msg.type === 'ts-cancel')) {
    enqueue(async () => {
      if (!isCycleSender(sender)) return;
      if (msg.type === 'ts-commit') await commit(msg.index);
      else if (msg.type === 'ts-cancel') endCycle(false);
    }).finally(() => sendResponse({ ok: true }));
    return true;
  }
  enqueue(async () => {
    if (!isCycleSender(sender)) return;
    if (msg.type === 'ts-commit') await commit(msg.index);
    else if (msg.type === 'ts-cancel') endCycle(false);
    else if (msg.type === 'ts-hover' && Number.isInteger(msg.index) && msg.index >= 0 && msg.index < cycle.items.length) {
      cycle.index = msg.index;
      armTimers();
    }
  });
});

// 表示中のタブの content script から 20 秒おきに届く信号。受け取るだけで service worker の休止が先延ばしになる
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'ts-keepalive') {
    port.onMessage.addListener(() => {});
  } else if (port.name === 'ts-picker-popup') {
    activePopupPort = port;
    if (cycle && cycle.mode === 'picker-popup') cycle.popupPort = port;
    port.onDisconnect.addListener(() => {
      if (activePopupPort === port) activePopupPort = null;
      if (cycle && cycle.mode === 'picker-popup' && (!cycle.popupPort || cycle.popupPort === port)) {
        enqueue(() => endCycle(false));
      }
    });
  }
});

// ---------- タブ・ウィンドウのイベント ----------

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  if (cycle && windowId === cycle.windowId && tabId !== cycle.hostTabId) enqueue(() => endCycle(true));
  scheduleCapture(windowId, tabId, 450);
});

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (cycle && cycle.mode !== 'picker-popup' && tabId === cycle.hostTabId && info.status === 'loading') {
    enqueue(() => endCycle(false));
  }
  if (info.status === 'complete' && tab.active) scheduleCapture(tab.windowId, tabId, 300);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  thumbCache.delete(tabId);
  chrome.storage.session.remove(`t:${tabId}`).catch(() => {});
  if (cycle && cycle.kind !== 'bookmarks' && cycle.tabIds.includes(tabId)) enqueue(() => endCycle(true));
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  // macOS ではアクションポップアップが開くと WINDOW_ID_NONE が飛ぶため、
  // picker-popup はここで閉じずポップアップ自身のクローズ（port.onDisconnect）に任せる
  if (cycle && cycle.mode !== 'picker-popup' && windowId !== cycle.windowId) enqueue(() => endCycle(true));
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  chrome.tabs
    .query({ active: true, windowId })
    .then(([t]) => t && scheduleCapture(windowId, t.id, 300))
    .catch(() => {});
});

// インストール・更新時、すでに開いているタブにも content script を入れておく
// 表示中のタブを最優先で注入＆サムネイル撮影し、裏タブは少しずつ注入して初回操作の詰まりを防ぐ
chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({});
  const injectable = tabs.filter((t) => !t.discarded && isInjectable(t.url));
  const activeTabs = injectable.filter((t) => t.active);
  const bgTabs = injectable.filter((t) => !t.active);
  await Promise.all(activeTabs.map((t) => injectTab(t.id)));
  for (const t of activeTabs) scheduleCapture(t.windowId, t.id, 300);
  for (let i = 0; i < bgTabs.length; i += 4) {
    await Promise.all(bgTabs.slice(i, i + 4).map((t) => injectTab(t.id)));
  }
});

chrome.runtime.onStartup.addListener(async () => {
  const tabs = await chrome.tabs.query({ active: true });
  for (const t of tabs) {
    if (isInjectable(t.url)) scheduleCapture(t.windowId, t.id, 400);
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
  selectBookmarkNodes,
  state: () => cycle && { mode: cycle.mode, kind: cycle.kind, index: cycle.index },
};
