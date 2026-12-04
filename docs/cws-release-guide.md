# Chrome ウェブストア公開ガイド — Kirikae

Chrome ウェブストア（CWS）へ公開するための手順・アップロード物・審査用入力テキストをまとめています。

## 1. 事前準備

1. **Chrome Web Store Developer アカウントの登録**（未登録の場合）
   - [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) に Google アカウントでログインし、登録料（初回のみ $5）を支払います。
   - **Account** タブで連絡先メールアドレスの認証（Verify）を完了させておきます。
2. **プライバシーポリシーの公開**
   - リポジトリの `PRIVACY.md` を GitHub（`main` ブランチ）に push し、誰でも閲覧できる状態にします。
   - リポジトリを Public にした場合の URL: `https://github.com/ryoheimatsumo/kirikae/blob/main/PRIVACY.md`（Private のままにする場合は公開 Gist 等に配置）
3. **提出用 ZIP のビルド**
   ```sh
   npm run pack
   ```
   - `dist/kirikae-v1.0.0.zip` が生成されます。
   - ストア提出時にエラーになる `manifest.json` の `"key"` は自動で除去され、テスト・ドキュメント類は除外されます（リポジトリの `manifest.json` 自体は変更されません）。

---

## 2. アップロードするファイル一覧

| 用途 | ファイル | 仕様 |
|---|---|---|
| 拡張機能パッケージ | `dist/kirikae-v1.0.0.zip` | MV3、`key` 除去済み |
| ストアアイコン | `docs/store/icon-store-128x128.png` | 128×128 PNG（CWS 推奨の 16px 余白付き） |
| スクリーンショット（必須） | `docs/store/screenshot-1280x800.png` | 1280×800 24-bit PNG（透過なし） |
| 小型プロモーションタイル（任意・推奨） | `docs/store/promo-small-440x280.png` | 440×280 24-bit PNG（透過なし） |

---

## 3. Store Listing（ストアの掲載情報）

- **Category（カテゴリ）**: `Productivity`（仕事効率化 / ツール）
- **Language（言語）**: デフォルトは `English`、ローカライズとして `Japanese` も追加可能（`manifest.json` の `_locales` と同期されます）

### Detailed Description — English

```text
Switch Chrome tabs in most-recently-used (MRU) order with a thumbnail overlay — like Alt+Tab, but for tabs.

KEY FEATURES
• Hold Ctrl and press your shortcut to open an overlay of tabs in the current window, ordered by most recently used (up to 10 tabs), with the previous tab preselected.
• Press the shortcut again to step through the list, then release Ctrl to switch.
• Quick tap to jump straight back to the previous tab without showing the overlay.
• Navigate with arrow keys or click any card; press Esc to cancel.
• Displays tab thumbnails stored in memory only (cleared automatically when Chrome quits).
• 100% local: no network requests, no analytics, no accounts.

SETUP AFTER INSTALL
1. Open chrome://extensions/shortcuts
2. Assign shortcuts to Kirikae (for example, Ctrl+Q for next tab and Ctrl+Shift+Q for previous tab).
   On macOS, use the Control key (not Command).

NOTES & LIMITATIONS
• Chrome extensions cannot draw overlays on restricted pages such as the New Tab page, chrome:// pages, the Chrome Web Store, or the built-in PDF viewer. On those pages, Kirikae switches tabs directly without showing the overlay.
• Thumbnails are captured shortly after a tab becomes visible; tabs not yet visited since Chrome started show their site icon instead.
```

### 詳細説明 — 日本語（Japanese ロケール用）

```text
Chrome のタブを、最近使った順（MRU）にサムネイル付きの一覧から切り替える拡張機能です。タブ版の Alt+Tab として使えます。

主な機能
・Ctrl を押したままショートカットを押すと、現在のウィンドウのタブが最近使った順に一覧表示されます（最大10件・直前のタブが選択済み）。
・ショートカットを押すたびに次の候補へ移り、Ctrl を離すとそのタブに切り替わります。
・すばやく1回押すと、一覧を出さずに直前のタブへすぐ戻れます。
・矢印キーでの移動、マウスクリックでの切り替え、Esc でのキャンセルに対応しています。
・各タブのサムネイルはメモリ上だけに保持され、Chrome を終了すると消去されます。
・外部への通信、利用状況の収集、アカウント登録はいずれも行いません。

インストール後の設定
1. chrome://extensions/shortcuts を開く
2. 「Kirikae」にショートカットを割り当てる（例: 次へ = Ctrl+Q、前へ = Ctrl+Shift+Q）
   ※ Mac では Command ではなく Control キーを使用します。

ご注意
・Chrome の仕様上、新しいタブ、`chrome://` 画面、Chrome ウェブストア、PDF ビューア上には一覧を表示できません。それらのページでは一覧を出さずに直接タブを切り替えます。
・サムネイルはタブを表示した直後に撮影するため、Chrome 起動後にまだ開いていないタブはサイトアイコン表示になります。
```

---

## 4. Privacy Practices（プライバシー審査タブ）

`<all_urls>` と `tabs` / `scripting` 権限を含むため、審査チームが内容を理解しやすいよう **英語** で具体的に記入します。以下をそのまま貼り付けられます。

### Single Purpose Description（単一目的の説明）

```text
Kirikae lets users switch tabs within the current Chrome window in most-recently-used (MRU) order using keyboard shortcuts and an in-page thumbnail overlay.
```

### Permission Justifications（権限ごとの使用理由）

- **`tabs`**
  ```text
  Required to query tabs in the current window (titles, URLs, and lastAccessed timestamps) to sort them in most-recently-used order, activate the user's selected tab, and respond to tab activation/closure events for thumbnail management.
  ```
- **`storage`**
  ```text
  Used for two local-only purposes: (1) chrome.storage.session stores downscaled tab thumbnails strictly in memory so they survive service worker suspension and are cleared when Chrome exits; (2) chrome.storage.local stores up to 50 local diagnostic switch events containing only timestamps, URL schemes (never full URLs or titles), and switch path status for troubleshooting.
  ```
- **`scripting`**
  ```text
  Used to inject the local overlay UI scripts (ui.js and content.js) into regular web tabs that were already open when Kirikae is installed or updated, or if a tab does not yet have the content script active, so the keyboard-driven overlay works immediately without requiring users to reload every tab.
  ```
- **`favicon`**
  ```text
  Used to render site icons from Chrome's local /_favicon/ cache inside the tab switcher cards and as a fallback before a tab's thumbnail has been captured.
  ```
- **Host permissions (`<all_urls>`)**
  ```text
  Required for two core behaviors across whatever web pages the user happens to have open: (1) injecting the Shadow DOM tab-switcher overlay and detecting Ctrl key release on the active page via content scripts, and (2) calling chrome.tabs.captureVisibleTab after tab activation/load to generate local in-memory thumbnails (activeTab alone cannot capture thumbnails on tab activation events). The extension never reads page content and makes zero network requests.
  ```

### Remote Code（リモートコードの使用）

- **選択**: `No, I am not using remote code`

### Data Usage（データ利用の申告）

- ユーザーデータ収集のチェックボックス: **すべて未チェック**（収集・送信なし）
- **Certifications（誓約チェックボックス）**: 3項目すべてにチェックを入れる
  - I do not sell or transfer user data to third parties...
  - I do not use or transfer user data for purposes that are unrelated to the item's single purpose
  - I do not use or transfer user data to determine creditworthiness or for lending purposes
- **Privacy policy URL**: 公開した `PRIVACY.md` の URL を入力

---

## 5. Distribution（公開設定）と審査提出

1. **Visibility（公開範囲）**:
   - 一般公開する場合は `Public`
   - まず自分だけで動作確認したい場合は `Unlisted`（限定公開）で審査を通し、動作を確認してから `Public` に切り替えるのも安全です
2. **Regions**: `All regions`（または対象国を選択）
3. 右上の **Save draft** → **Submit for review** をクリック

---

## 6. 公開後にやること

1. **拡張機能 ID の確認**
   - Chrome ウェブストアにアップロードすると、ストア専用の新しい拡張機能 ID が割り当てられます（開発用の `manifest.json` の `key` で固定していた `pmfcgdghobdnhnokmaaefbbefdombgmk` とは異なります）。
2. **`README.md` / `README.ja.md` の更新**
   - インストール欄を Chrome ウェブストアの公開リンクに更新する。
   - `Ctrl+Tab` 割り当て用スニペットの `extensionId` をストア公開版の拡張機能 ID に更新する（またはストア版・unpacked 版の両方を案内する）。
3. **次回バージョンアップ時の手順**
   - `manifest.json` と `package.json` の `version` を同じ値に上げる（例: `1.0.1`）
   - `npm test` で E2E テストを通す
   - `npm run pack` で新しい ZIP を生成し、Developer Dashboard の **Package → Upload new package** からアップロードする
