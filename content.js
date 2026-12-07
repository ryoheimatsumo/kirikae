// Kirikae — content script
// トップフレーム: 一覧の表示と、Ctrl を離したこと・ピッカー操作の検知。
// サブフレーム: キー入力をトップフレームに転送するだけ（iframe にフォーカスがあっても拾うため）。
// ページの内容は読まない。外部への通信もしない。

(() => {
  const CLEANUP_EVENT = '__kirikae_cleanup__';
  const instanceId = Math.random().toString(36).slice(2) + Date.now().toString(36);

  // 拡張機能を再読み込みしたあとに古い Isolated World のインスタンスが残っていたら DOM イベント経由で片付ける
  if (typeof window.__kirikaeCleanup === 'function') {
    try {
      window.__kirikaeCleanup();
    } catch (_) {}
  }
  try {
    document.dispatchEvent(new CustomEvent(CLEANUP_EVENT, { detail: instanceId }));
  } catch (_) {}

  const ac = new AbortController();
  const on = (target, type, fn) => target.addEventListener(type, fn, { capture: true, signal: ac.signal });
  const TAG = '__kirikae';
  const isContextAlive = () => {
    try {
      return !!chrome.runtime && !!chrome.runtime.id;
    } catch (_) {
      return false;
    }
  };

  let cleanup = () => ac.abort();
  on(document, CLEANUP_EVENT, (e) => {
    if (e.detail !== instanceId) cleanup();
  });

  if (window !== window.top) {
    const isNavKey = (e) =>
      e.type === 'keydown' &&
      (/^(Escape|Enter|Arrow(Left|Right|Up|Down))$/.test(e.key) ||
        (/^[1-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey));
    const forward = (e) => {
      if (!isContextAlive()) {
        cleanup();
        return;
      }
      if (e.key === 'Control' || isNavKey(e)) {
        try {
          window.top.postMessage({ [TAG]: 1, type: e.type, key: e.key }, '*');
        } catch (_) {}
      }
    };
    on(window, 'keydown', forward);
    on(window, 'keyup', forward);
    window.__kirikaeCleanup = cleanup;
    return;
  }

  // 再読み込み前の孤立したオーバーレイ要素があれば消しておく
  document.querySelectorAll('kirikae-switcher').forEach((n) => n.remove());

  const QUICK_TAP_WINDOW_MS = 1500; // この時間内に Ctrl を押して離していたら「すばやく 1 回押した」とみなす
  const HELD_STALE_MS = 60000; // これより前の「押している」記録は信用しない

  // Ctrl を最後に押した・離した時刻（0 = このページではまだ見ていない）
  let ctrlDownAt = 0;
  let ctrlUpAt = 0;
  let state = null; // { items, index, timed, picker, view }

  const send = (msg) => {
    if (!isContextAlive()) {
      cleanup();
      return;
    }
    try {
      chrome.runtime.sendMessage(msg).catch(() => {});
    } catch (_) {
      cleanup();
    }
  };

  // ---------- キー入力 ----------

  function handleKey(type, key, ev) {
    if (!isContextAlive()) {
      cleanup();
      return;
    }
    if (key === 'Control') {
      if (type === 'keydown') {
        if (!ev || !ev.repeat) ctrlDownAt = Date.now();
      } else {
        ctrlUpAt = Date.now();
        if (state && !state.picker) commit();
      }
      return;
    }
    if (!state || type !== 'keydown') return;
    let handled = true;
    if (key === 'Escape') cancel();
    else if (key === 'Enter') state.items.length ? commit() : cancel();
    else if (/^Arrow(Left|Right|Up|Down)$/.test(key)) moveKey(key);
    else if (
      state.picker &&
      /^[1-9]$/.test(key) &&
      (!ev || (!ev.ctrlKey && !ev.metaKey && !ev.altKey))
    ) {
      const idx = Number(key) - 1;
      if (idx < state.items.length) commit(idx);
      else handled = false;
    } else handled = false;
    if (handled && ev) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
    }
  }

  on(window, 'keydown', (e) => handleKey('keydown', e.key, e));
  on(window, 'keyup', (e) => handleKey('keyup', e.key, e));
  on(window, 'message', (e) => {
    const d = e.data;
    if (d && d[TAG] === 1 && typeof d.key === 'string' && (d.type === 'keydown' || d.type === 'keyup')) {
      handleKey(d.type, d.key, null);
    }
  });
  // 「押している」と思っていたのに、Ctrl なしでマウスが動いた = 離したのを取りこぼしていた
  // 逆に Ctrl 付きで動いたなら Ctrl が押下中であることを記録する
  on(window, 'mousemove', (e) => {
    if (!isContextAlive()) {
      cleanup();
      return;
    }
    if (e.ctrlKey && (!ctrlDownAt || ctrlUpAt >= ctrlDownAt)) ctrlDownAt = Date.now();
    if (state && state.view && !state.timed && !state.picker && !e.ctrlKey && (e.movementX || e.movementY)) commit();
  });
  on(window, 'blur', () =>
    setTimeout(() => {
      if (!isContextAlive()) {
        cleanup();
        return;
      }
      if (document.hasFocus()) return; // ページ内の iframe にフォーカスが移っただけ
      ctrlUpAt = Date.now();
      if (state && !state.timed) cancel();
    }, 0)
  );
  on(document, 'visibilitychange', () => {
    if (document.hidden && state) cancel();
  });

  // ---------- background からの指示 ----------

  function ctrlState() {
    const now = Date.now();
    if (!ctrlDownAt) return 'unknown';
    if (ctrlUpAt >= ctrlDownAt) return now - ctrlDownAt < QUICK_TAP_WINDOW_MS ? 'tapped' : 'unknown';
    return now - ctrlDownAt < HELD_STALE_MS ? 'held' : 'unknown';
  }

  const onMessage = (msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'ts-show') {
      const items = Array.isArray(msg.items) ? msg.items : [];
      const index = msg.index | 0;
      if (msg.picker) {
        open(items, index, false, {
          picker: true,
          heading: msg.heading,
          emptyText: msg.emptyText,
          hint: msg.hint,
          showKeys: !!msg.showKeys,
        });
        sendResponse({ ok: true, picker: true });
        return;
      }
      const focused = document.hasFocus();
      const ctrl = focused ? ctrlState() : 'unknown';
      if (ctrl === 'tapped') {
        sendResponse({ ok: true, released: true, ctrl });
        return;
      }
      const timed = ctrl !== 'held';
      open(items, index, timed, { picker: false });
      sendResponse({ ok: true, timed, ctrl, focused });
    } else if (msg.type === 'ts-thumbs') {
      if (state && state.view && Array.isArray(msg.thumbs)) {
        msg.thumbs.forEach((t, i) => t && state.view.setThumb(i, t));
      }
    } else if (msg.type === 'ts-select') {
      if (state) {
        state.index = msg.index | 0;
        if (state.view) state.view.paint(state.index);
      }
    } else if (msg.type === 'ts-hide') {
      close();
    }
  };
  chrome.runtime.onMessage.addListener(onMessage);

  cleanup = () => {
    ac.abort();
    close();
    try {
      chrome.runtime.onMessage.removeListener(onMessage);
    } catch (_) {}
  };
  window.__kirikaeCleanup = cleanup;

  // ---------- 一覧 ----------

  function open(items, index, timed, opts = {}) {
    close();
    document.querySelectorAll('kirikae-switcher').forEach((n) => n.remove());
    state = { items, index, timed, picker: !!opts.picker, view: null };
    const ui = globalThis.__kirikaeUI;
    if (!ui) return;
    state.view = ui.mount(document.documentElement || document.body, {
      items,
      index,
      mode: 'overlay',
      heading: opts.heading,
      emptyText: opts.emptyText,
      hint: opts.hint,
      showKeys: opts.showKeys,
      onSelect: select,
      onCommit: commit,
      onCancel: cancel,
    });
  }

  function close() {
    if (state && state.view) state.view.remove();
    state = null;
  }

  // ---------- 裏側（service worker）を休止させない ----------
  // 休止から起き上がるのに数百ミリ秒かかり、一覧が出るのが遅くなるため、
  // 表示中のタブから 20 秒おきに軽い信号を送って起こしておく。表示されていないタブは送らない。
  let keepAlivePort = null;
  function keepAlive() {
    if (!isContextAlive()) {
      cleanup();
      return;
    }
    if (document.visibilityState !== 'visible') {
      if (keepAlivePort) {
        try {
          keepAlivePort.disconnect();
        } catch (_) {}
        keepAlivePort = null;
      }
      return;
    }
    try {
      if (!keepAlivePort) {
        keepAlivePort = chrome.runtime.connect({ name: 'ts-keepalive' });
        keepAlivePort.onDisconnect.addListener(() => {
          keepAlivePort = null;
          if (!isContextAlive()) cleanup();
        });
      }
      keepAlivePort.postMessage(0);
    } catch (_) {
      keepAlivePort = null;
      if (!isContextAlive()) cleanup();
    }
  }
  const keepAliveTimer = setInterval(keepAlive, 20000);
  ac.signal.addEventListener('abort', () => {
    clearInterval(keepAliveTimer);
    if (keepAlivePort) {
      try {
        keepAlivePort.disconnect();
      } catch (_) {}
    }
  });
  on(document, 'visibilitychange', keepAlive);
  keepAlive();

  function commit(index) {
    if (!state) return;
    const i = Number.isInteger(index) ? index : state.index;
    close();
    send({ type: 'ts-commit', index: i });
  }

  function cancel() {
    if (!state) return;
    close();
    send({ type: 'ts-cancel' });
  }

  function select(i) {
    if (!state || state.index === i) return;
    state.index = i;
    send({ type: 'ts-hover', index: i });
    if (state.view) state.view.paint(i);
  }

  function moveKey(key) {
    if (!state || !state.items.length) return;
    const cols = state.view ? state.view.cols : 5;
    const ui = globalThis.__kirikaeUI;
    const next = ui && ui.nextIndex ? ui.nextIndex(state.index, state.items.length, cols, key) : state.index;
    select(next);
  }
})();
