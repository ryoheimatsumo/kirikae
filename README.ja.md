<p align="center"><img src="icons/icon128.png" width="96" height="96" alt="Kirikae のアイコン"></p>

# Kirikae

**最近使った Chrome のタブを、画面のサムネイルを見ながら選べます。**

[English README](README.md)

![Kirikae の一覧表示](docs/screenshot.png)

## できること

- <kbd>Ctrl</kbd> を押したままショートカットを押すと、今のウィンドウのタブが最近使った順に一覧で出る（最大10件）。直前のタブが選ばれた状態で開く
- ショートカットを押すたびに選択が次へ移り、<kbd>Ctrl</kbd> を離すとそのタブに切り替わる
- すばやく1回押すと、一覧を出さずに直前のタブへ切り替わる
- 固定タブ一覧（今のウィンドウの固定タブを左からの順で表示）と、ブックマークバー一覧（直下のサイトを表示、既存タブがあれば切替・なければ新規タブで開く）を同じ一覧 UI のピッカーで開ける
- 各タブのサムネイルを表示する（メモリ上だけに保持）
- 外部への通信、利用状況の収集、アカウント登録はいずれもなし

## インストール

[Chrome ウェブストアから Kirikae をインストール](https://chromewebstore.google.com/detail/kirikae/iklcfbkecdpdimpemlcpbpfciekpmdml)できます。

このリポジトリからパッケージ化されていない拡張機能として読み込む場合は、以下の手順を使います。

1. このリポジトリを clone する（または ZIP でダウンロードして展開する）
2. `chrome://extensions` を開き、右上の「デベロッパー モード」をオンにする
3. 「パッケージ化されていない拡張機能を読み込む」を押し、リポジトリのフォルダを選ぶ

## ショートカットの設定

1.0.1 以降を新規インストールすると、次のショートカットが割り当てられます。変更したい場合や、別のショートカットと競合して割り当てられなかった場合は、`chrome://extensions/shortcuts` で「Kirikae」の割り当てを設定できます。

| コマンド | デフォルトのキー |
|---|---|
| 最近使った順に次のタブへ | <kbd>Ctrl</kbd>+<kbd>Q</kbd> |
| 最近使った順に前のタブへ | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Q</kbd> |
| 固定タブの一覧を開く | 任意のキー（例: <kbd>Alt</kbd>+<kbd>P</kbd>） |
| ブックマークバーの一覧を開く | 任意のキー（例: <kbd>Alt</kbd>+<kbd>B</kbd>） |

Mac では <kbd>Command</kbd> ではなく <kbd>Control</kbd> キーを使う。

### Ctrl+Tab に割り当てる（任意）

Chrome はショートカットの設定画面で <kbd>Ctrl</kbd>+<kbd>Tab</kbd> を選ばせないので、開発者ツールから割り当てる。

1. `chrome://extensions/shortcuts` を開く
2. 開発者ツールを開き（Mac は <kbd>⌘</kbd><kbd>⌥</kbd><kbd>J</kbd>、それ以外は <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>J</kbd>）、次を実行する

```js
const extensionId = "iklcfbkecdpdimpemlcpbpfciekpmdml"; // Chrome ウェブストア版
for (const [commandName, keybinding] of [["cycle-forward", "Ctrl+Tab"], ["cycle-backward", "Ctrl+Shift+Tab"]]) {
  chrome.developerPrivate.updateExtensionCommand({ extensionId, commandName, keybinding });
}
```

パッケージ化されていない版では、拡張機能 ID に `pmfcgdghobdnhnokmaaefbbefdombgmk` を使います。割り当て後に並び順で隣のタブへ移るには、<kbd>⌘</kbd><kbd>⌥</kbd><kbd>→</kbd> / <kbd>←</kbd>（Mac）か <kbd>Ctrl</kbd>+<kbd>PgDn</kbd> / <kbd>PgUp</kbd> を使います。拡張機能を削除すると、割り当ても消えます。

## 操作

| 操作 | 動き |
|---|---|
| <kbd>Ctrl</kbd> を押したままショートカット | 直前のタブを選んだ状態で一覧を開く。押すたびに次へ移る |
| <kbd>Ctrl</kbd> を押したまま逆順のショートカット | 前へ移る |
| <kbd>Ctrl</kbd> を離す | 選んでいるタブに切り替える |
| すばやく1回押す | 一覧を出さずに直前のタブへ切り替える |
| <kbd>Esc</kbd> | 切り替えずに閉じる |
| 矢印キー、マウスでのクリック | 選択の移動、クリックしたタブへ切り替え |
| 固定タブ / ブックマーク一覧のショートカット | 開きっぱなしの一覧を開く（再押下で閉じる）。矢印キー・<kbd>1</kbd>〜<kbd>9</kbd>・クリック・<kbd>Enter</kbd> で決定、<kbd>Esc</kbd> で閉じる |

## 制約

- 拡張機能が一覧を描けるのは普通の Web ページだけ。新しいタブ、`chrome://` の画面、Chrome ウェブストア、PDF 表示では、通常のタブ切り替えは一覧を出さず最後に押してから 0.6 秒で切り替える（固定タブ / ブックマーク一覧は別ウィンドウを開かず、ツールバーのアクションポップアップで開く）
- サイドパネル、ツールバー、タブバーなどブラウザ本体の画面は覆えない。一覧が重なるのはページの表示領域だけ
- <kbd>Ctrl</kbd> を押しているかどうかがわからないとき（アドレスバーに入力中、インストール直後など）は、一覧を出したうえで、最後に押してから 0.9 秒で切り替える。その前に <kbd>Ctrl</kbd> を離したことがわかれば、すぐ切り替える
- 一覧は最前面の層（top layer）に出すので、ページ側のモーダル画面の上にも表示される。ただし、モーダル画面が開いている間は一覧のマウス操作は効かない（キー操作は効く）
- サムネイルはタブを表示してから約 0.5 秒後に撮る。ちらっと見ただけのタブや、Chrome の起動後にまだ開いていないタブはアイコン表示になる
- 動作確認は Mac の Chrome のみ。Windows と Linux は未確認

## プライバシーと権限

外部への通信はしない。サムネイルは `chrome.storage.session` に置く。メモリ上だけに保持され、Chrome を終了すると消える。

| 権限 | 用途 |
|---|---|
| `tabs` | 一覧を作るためのタブのタイトルと URL の取得、タブの切り替え |
| `bookmarks` | ブックマークバー直下のサイト一覧の取得 |
| `storage` | サムネイルの一時保存と、短い診断記録 |
| `scripting` | インストール前から開いていたタブへの、一覧表示用スクリプトの追加 |
| `favicon` | Chrome 内のキャッシュからのサイトのアイコン表示 |
| 全サイトへのアクセス | ページ上への一覧の表示と、表示中のタブのサムネイル撮影 |

一覧表示用のスクリプトはページの内容を読まない。見ているのは <kbd>Ctrl</kbd>、矢印キー、<kbd>Enter</kbd>、<kbd>Esc</kbd> の入力だけ。

## うまく動かないとき

直近 50 回分の切り替えを、`chrome.storage.local` の `diag` に記録している。残すのは URL のスキームと経路だけで、URL は記録しない。

見るには、`chrome://extensions` で Kirikae の「Service Worker」を開き、コンソールで `(await chrome.storage.local.get('diag')).diag` を実行する。

| `path` | 意味 |
|---|---|
| `overlay` | 一覧を表示し、<kbd>Ctrl</kbd> を離したら切り替え |
| `overlay-timed` | 一覧を表示し、時間で切り替え（<kbd>Ctrl</kbd> の状態が不明） |
| `quick` | すばやく1回押したと判定し、一覧を出さずに切り替え |
| `direct` | 一覧を出せないページのため、時間で切り替え（`why` に理由） |

ソースを書き換えたら、`chrome://extensions` で再読み込みボタンを押す。古いファイルと新しいファイルが混ざると、一覧が出なくなることがある。

## 開発

```sh
npm install
npx playwright install chromium
npm test
```

テストは、Playwright 付属の Chromium に拡張機能を読み込み、service worker のテスト用フック（`globalThis.__kirikaeTest`）から操作する。

| ファイル | 役割 |
|---|---|
| `manifest.json` | Manifest V3。`key` でパッケージ化されていない拡張機能のIDを固定している。Chrome ウェブストアに出すときは削除する |
| `background.js` | 最近使った順の並べ替え、切り替え、サムネイル、休止防止 |
| `content.js` | ページ上での一覧の表示と、<kbd>Ctrl</kbd> を離したことの検知 |
| `ui.js` | 一覧の描画 |
| `picker.html` / `picker.js` | `chrome://` 等の一覧を重ねられないページ向けのアクションポップアップ |
| `_locales/` | 英語と日本語の文言 |

## ライセンス

[MIT](LICENSE)
