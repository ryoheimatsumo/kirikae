// Kirikae — 一覧の描画（ページ上に重ねて表示する）
(() => {
  const CSS = `
    :host { all: initial; }
    .backdrop {
      position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
      background: rgba(0, 0, 0, .22);
    }
    .window { display: block; }
    .backdrop, .window {
      font: 13px/1.35 -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Segoe UI", sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .panel {
      display: grid; grid-template-columns: repeat(var(--cols), 220px); gap: 12px;
      padding: 16px; border-radius: 18px; max-width: 92vw; max-height: 86vh; overflow-y: auto; box-sizing: border-box;
      background: rgb(248, 248, 250); box-shadow: 0 24px 70px rgba(0, 0, 0, .35);
    }
    .panel.is-empty { grid-template-columns: minmax(280px, max-content); }
    .window .panel { max-width: 740px; max-height: 580px; overflow-y: auto; box-shadow: none; border-radius: 0; background: transparent; }
    .header {
      grid-column: 1 / -1; display: flex; align-items: baseline; justify-content: space-between; gap: 16px;
      padding: 0 4px 2px; color: #1d1d1f;
    }
    .heading { font-size: 14px; font-weight: 700; white-space: nowrap; }
    .hint { font-size: 11px; color: #6e6e73; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .empty {
      grid-column: 1 / -1; padding: 24px 16px; text-align: center; color: #6e6e73; white-space: nowrap;
    }
    .card {
      width: 220px; box-sizing: border-box; padding: 8px; border-radius: 12px;
      border: 2px solid transparent; color: #1d1d1f; cursor: pointer;
    }
    .card.sel { border-color: #2f6fed; background: rgba(47, 111, 237, .10); }
    .thumb {
      position: relative; width: 200px; height: 125px; border-radius: 8px; overflow: hidden; background: #e6e6eb;
    }
    .media {
      width: 100%; height: 100%; display: flex; align-items: center; justify-content: center;
    }
    .shot { width: 100%; height: 100%; object-fit: cover; object-position: top left; display: block; }
    .big { width: 40px; height: 40px; }
    .key {
      position: absolute; top: 6px; left: 6px; min-width: 20px; height: 20px; padding: 0 5px;
      box-sizing: border-box; border-radius: 6px; background: rgba(29, 29, 31, .72); color: #fff;
      font-size: 11px; font-weight: 700; line-height: 20px; text-align: center; pointer-events: none;
    }
    .meta { display: flex; align-items: center; gap: 6px; margin-top: 8px; min-width: 0; }
    .fav { width: 16px; height: 16px; flex: none; }
    .title { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-weight: 600; }
    .host {
      margin-top: 2px; color: #6e6e73; font-size: 11px;
      display: flex; align-items: center; gap: 5px; min-width: 0;
    }
    .host-text { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .dot { width: 6px; height: 6px; border-radius: 50%; background: #2f6fed; flex: none; }
    @media (prefers-color-scheme: dark) {
      .panel { background: rgb(38, 38, 42); }
      .header { color: #f2f2f7; }
      .hint, .empty { color: #a1a1a6; }
      .card { color: #f2f2f7; }
      .card.sel { border-color: #6b97ff; background: rgba(107, 151, 255, .18); }
      .thumb { background: #3a3a40; }
      .key { background: rgba(0, 0, 0, .72); }
      .host { color: #a1a1a6; }
      .dot { background: #6b97ff; }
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

  // mode: 'overlay'（ページの上に重ねる）| 'window'（ページ全体を一覧にする）
  function mount(parent, { items, index, mode, heading, emptyText, hint, showKeys, onSelect, onCommit, onCancel }) {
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

    const maxCols = mode === 'window' ? 3 : 5;
    const cols = Math.max(1, Math.min(items.length, maxCols));
    const panel = el('div', 'panel');
    panel.style.setProperty('--cols', String(cols));

    if (heading || hint) {
      const header = el('div', 'header');
      if (heading) header.appendChild(el('span', 'heading', heading));
      if (hint && items.length) header.appendChild(el('span', 'hint', hint));
      panel.appendChild(header);
    }

    const mediaSlots = [];
    const setThumb = (media, dataUrl) => {
      const img = el('img', 'shot');
      img.alt = '';
      img.decoding = 'async';
      img.onload = () => media.replaceChildren(img);
      img.src = dataUrl;
    };

    let cards = [];
    if (!items.length) {
      panel.classList.add('is-empty');
      panel.appendChild(el('div', 'empty', emptyText || ''));
    } else {
      cards = items.map((it, i) => {
        const card = el('div', 'card');
        const thumb = el('div', 'thumb');
        const media = el('div', 'media');
        mediaSlots.push(media);
        media.appendChild(icon('big', it.url)); // サムネイルが届くまではアイコンを出しておく
        if (it.thumb) setThumb(media, it.thumb);
        thumb.appendChild(media);
        if (showKeys && i < 9) thumb.appendChild(el('span', 'key', String(i + 1)));

        const meta = el('div', 'meta');
        meta.append(icon('fav', it.url), el('span', 'title', it.title || it.url));

        const hostRow = el('div', 'host');
        if (it.open) hostRow.appendChild(el('span', 'dot'));
        hostRow.appendChild(el('span', 'host-text', hostname(it.url) || it.url));

        card.append(thumb, meta, hostRow);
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
    }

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
      cols,
      paint(sel) {
        cards.forEach((c, i) => {
          const active = i === sel;
          c.classList.toggle('sel', active);
          if (active) {
            if (sel < cols) panel.scrollTop = 0;
            else c.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }
        });
      },
      setThumb(i, dataUrl) {
        if (mediaSlots[i] && dataUrl) setThumb(mediaSlots[i], dataUrl);
      },
      remove() {
        host.remove();
      },
    };
    if (cards.length) view.paint(index);
    return view;
  }

  function nextIndex(index, length, cols, key) {
    if (!length) return 0;
    if (key === 'ArrowRight') return (index + 1) % length;
    if (key === 'ArrowLeft') return (index - 1 + length) % length;
    if (length <= cols) return key === 'ArrowDown' ? (index + 1) % length : (index - 1 + length) % length;
    const row = Math.floor(index / cols);
    const lastRow = Math.floor((length - 1) / cols);
    if (key === 'ArrowDown') return row < lastRow ? Math.min(index + cols, length - 1) : index % cols;
    if (key === 'ArrowUp') return row > 0 ? index - cols : Math.min(lastRow * cols + index, length - 1);
    return index;
  }

  // 拡張機能の再読み込み後に古い定義が残っていても、常に新しいもので上書きする
  globalThis.__kirikaeUI = { mount, nextIndex };
})();
