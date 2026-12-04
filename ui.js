// Kirikae — 一覧の描画（ページ上に重ねて表示する）
(() => {
  const CSS = `
    :host { all: initial; }
    .backdrop {
      position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
      background: rgba(0, 0, 0, .22);
    }
    .window { display: flex; align-items: center; justify-content: center; min-height: 100vh; }
    .backdrop, .window {
      font: 13px/1.35 -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Segoe UI", sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .panel {
      display: grid; grid-template-columns: repeat(var(--cols), 220px); gap: 12px;
      padding: 16px; border-radius: 18px; max-width: 92vw; box-sizing: border-box;
      background: rgb(248, 248, 250); box-shadow: 0 24px 70px rgba(0, 0, 0, .35);
    }
    .window .panel { max-width: none; box-shadow: none; border-radius: 0; background: transparent; }
    .card {
      width: 220px; box-sizing: border-box; padding: 8px; border-radius: 12px;
      border: 2px solid transparent; color: #1d1d1f; cursor: pointer;
    }
    .card.sel { border-color: #2f6fed; background: rgba(47, 111, 237, .10); }
    .thumb {
      width: 200px; height: 125px; border-radius: 8px; overflow: hidden; background: #e6e6eb;
      display: flex; align-items: center; justify-content: center;
    }
    .shot { width: 100%; height: 100%; object-fit: cover; object-position: top left; display: block; }
    .big { width: 40px; height: 40px; }
    .meta { display: flex; align-items: center; gap: 6px; margin-top: 8px; min-width: 0; }
    .fav { width: 16px; height: 16px; flex: none; }
    .title { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-weight: 600; }
    .host { margin-top: 2px; color: #6e6e73; font-size: 11px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    @media (prefers-color-scheme: dark) {
      .panel { background: rgb(38, 38, 42); }
      .card { color: #f2f2f7; }
      .card.sel { border-color: #6b97ff; background: rgba(107, 151, 255, .18); }
      .thumb { background: #3a3a40; }
      .host { color: #a1a1a6; }
    }
  `;

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const faviconUrl = (pageUrl) =>
    chrome.runtime.getURL('/_favicon/?pageUrl=' + encodeURIComponent(pageUrl || '') + '&size=32');
  const hostname = (u) => {
    try {
      return new URL(u).hostname;
    } catch (_) {
      return '';
    }
  };
  const icon = (cls, pageUrl) => {
    const img = el('img', cls);
    img.alt = '';
    img.src = faviconUrl(pageUrl);
    img.onerror = () => (img.style.visibility = 'hidden');
    return img;
  };

  // mode: 'overlay'（ページの上に重ねる）| 'window'（ページ全体を一覧にする。現在は未使用）
  function mount(parent, { items, index, mode, onSelect, onCommit, onCancel }) {
    const host = document.createElement('kirikae-switcher');
    host.style.cssText =
      mode === 'overlay'
        ? 'all: initial; position: fixed; inset: 0; z-index: 2147483647; display: block; width: 100vw; height: 100vh;' +
          ' max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: transparent; overflow: visible;'
        : 'all: initial; display: block;';
    const root = host.attachShadow({ mode: 'open' });
    root.appendChild(el('style', null, CSS));

    const outer = el('div', mode === 'overlay' ? 'backdrop' : 'window');
    outer.addEventListener('mousedown', (e) => {
      if (e.target === outer) {
        e.preventDefault();
        onCancel();
      }
    });
    // 一覧が出た瞬間にカーソルの下のカードが勝手に選ばれないよう、実際にマウスが動いてから反応させる
    let pointerArmed = false;
    outer.addEventListener('mousemove', (e) => {
      if (e.movementX || e.movementY) pointerArmed = true;
    });

    const panel = el('div', 'panel');
    panel.style.setProperty('--cols', String(Math.max(1, Math.min(items.length, 5))));
    const thumbs = [];
    const setThumb = (thumb, it, dataUrl) => {
      const img = el('img', 'shot');
      img.alt = '';
      img.decoding = 'async';
      img.onload = () => thumb.replaceChildren(img);
      img.src = dataUrl;
    };
    const cards = items.map((it, i) => {
      const card = el('div', 'card');
      const thumb = el('div', 'thumb');
      thumbs.push(thumb);
      thumb.appendChild(icon('big', it.url)); // サムネイルが届くまではアイコンを出しておく
      if (it.thumb) setThumb(thumb, it, it.thumb);
      const meta = el('div', 'meta');
      meta.append(icon('fav', it.url), el('span', 'title', it.title || it.url));
      card.append(thumb, meta, el('div', 'host', hostname(it.url)));
      card.addEventListener('mousemove', () => {
        if (pointerArmed) onSelect(i);
      });
      card.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onCommit(i);
      });
      panel.appendChild(card);
      return card;
    });

    outer.appendChild(panel);
    root.appendChild(outer);
    if (mode === 'overlay') host.setAttribute('popover', 'manual');
    parent.appendChild(host);
    if (mode === 'overlay' && typeof host.showPopover === 'function') {
      // top layer に出す。ページ側のモーダル（<dialog> 等）や transform の影響を受けず、必ず最前面に表示される
      try {
        host.showPopover();
      } catch (_) {}
    }

    const view = {
      host,
      panel,
      paint(sel) {
        cards.forEach((c, i) => c.classList.toggle('sel', i === sel));
      },
      setThumb(i, dataUrl) {
        if (thumbs[i] && dataUrl) setThumb(thumbs[i], items[i], dataUrl);
      },
      remove() {
        host.remove();
      },
    };
    view.paint(index);
    return view;
  }

  // 拡張機能の再読み込み後に古い定義が残っていても、常に新しいもので上書きする
  globalThis.__kirikaeUI = { mount };
})();
