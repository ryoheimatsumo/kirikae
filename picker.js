// Kirikae — Chrome action popup for pinned tabs / bookmarks picker (used on restricted pages or toolbar click)
(() => {
  let state = null; // { items, index, view }
  let done = false;

  const port = chrome.runtime.connect({ name: 'ts-picker-popup' });
  port.onMessage.addListener((msg) => {
    if (msg && msg.type === 'ts-hide') {
      done = true;
      window.close();
    }
  });

  const send = (msg) => {
    try {
      chrome.runtime.sendMessage(msg).catch(() => {});
    } catch (_) {}
  };

  function commit(index) {
    if (done || !state) return;
    done = true;
    const i = Number.isInteger(index) ? index : state.index;
    chrome.runtime
      .sendMessage({ type: 'ts-commit', index: i })
      .catch(() => {})
      .finally(() => window.close());
  }

  function cancel() {
    if (done) return;
    done = true;
    chrome.runtime
      .sendMessage({ type: 'ts-cancel' })
      .catch(() => {})
      .finally(() => window.close());
  }

  function select(i) {
    if (!state || state.index === i) return;
    state.index = i;
    send({ type: 'ts-hover', index: i });
    if (state.view) state.view.paint(i);
  }

  window.addEventListener('keydown', (e) => {
    if (!state) return;
    let handled = true;
    if (e.key === 'Escape') cancel();
    else if (e.key === 'Enter') state.items.length ? commit() : cancel();
    else if (/^Arrow(Left|Right|Up|Down)$/.test(e.key)) {
      const ui = globalThis.__kirikaeUI;
      if (state.items.length && ui && ui.nextIndex) {
        select(ui.nextIndex(state.index, state.items.length, state.view.cols, e.key));
      }
    } else if (/^[1-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const idx = Number(e.key) - 1;
      if (idx < state.items.length) commit(idx);
      else handled = false;
    } else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'ts-thumbs' && state && state.view && Array.isArray(msg.thumbs)) {
      msg.thumbs.forEach((t, i) => t && state.view.setThumb(i, t));
    } else if (msg.type === 'ts-hide') {
      done = true;
      window.close();
    }
  });

  chrome.runtime.sendMessage({ type: 'ts-picker-ready' }).then((data) => {
    if (!data || !data.ok) {
      window.close();
      return;
    }
    if (data.heading) document.title = `${data.heading} — Kirikae`;
    const items = Array.isArray(data.items) ? data.items : [];
    const index = data.index | 0;
    const ui = globalThis.__kirikaeUI;
    state = { items, index, view: null };
    state.view = ui.mount(document.body, {
      items,
      index,
      mode: 'window',
      heading: data.heading,
      emptyText: data.emptyText,
      hint: data.hint,
      showKeys: !!data.showKeys,
      onSelect: select,
      onCommit: commit,
      onCancel: cancel,
    });
    if (Array.isArray(data.thumbs)) {
      data.thumbs.forEach((t, i) => t && state.view.setThumb(i, t));
    }
    window.focus();
  }).catch(() => window.close());
})();
