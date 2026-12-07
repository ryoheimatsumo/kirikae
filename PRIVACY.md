# Privacy Policy — Kirikae

*Last updated: 2026-12-04*

[日本語版はこちら](#プライバシーポリシー--kirikae)

## Overview

**Kirikae** is a Chrome extension that lets you switch tabs in most-recently-used order with a thumbnail overlay. Kirikae operates entirely on your device. It does **not** make any external network requests, does **not** collect or transmit user data, and does **not** use analytics, telemetry, ads, or user accounts.

## Information Accessed Locally

To provide the tab switcher, Kirikae accesses the following data strictly on your local machine:

1. **Tab metadata (`tabs` permission)**
   - Reads the titles, URLs, pinned state, and last-accessed timestamps of tabs in your current Chrome window to render the switcher and pinned-tab lists.
   - Never stored persistently or sent outside Chrome.
2. **Bookmarks (`bookmarks` permission)**
   - Reads direct items in your Bookmarks Bar locally to display the bookmarks picker and switch to or open the selected site.
   - Never stored persistently or sent outside Chrome.
3. **Tab thumbnails (`<all_urls>` host permission & `storage` permission)**
   - Captures a screenshot of the currently visible tab, downscales it locally to a small thumbnail, and keeps it exclusively in `chrome.storage.session` (in-memory storage).
   - Thumbnails are capped at 60 entries, removed when their tab is closed, and automatically cleared when Chrome exits.
4. **Favicons (`favicon` permission)**
   - Displays site icons from Chrome's local `/_favicon/` cache.
5. **Local diagnostic log (`storage` permission)**
   - Keeps the last 50 switch events in `chrome.storage.local` under the key `diag` for local troubleshooting.
   - Each entry records only the timestamp, URL scheme (for example, `https` or `chrome`), and the internal switch path/status. Full URLs, domain names, tab titles, and page contents are **never** recorded.
6. **Keyboard & overlay interaction (`scripting` permission & content scripts)**
   - Injects the overlay UI script into regular web pages (including tabs that were already open when Kirikae was installed).
   - Listens only for `Ctrl`, `Esc`, `Enter`, arrow keys, and mouse actions on the overlay itself. Kirikae never reads page contents, form inputs, cookies, or passwords.

## Data Sharing and Third Parties

Kirikae does **not** collect, transmit, sell, or share any data with the developer or any third party.

## Chrome Web Store User Data Policy

Kirikae's use of information received from Google APIs adheres to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/), including the Limited Use requirements.

## Contact

If you have questions about this privacy policy, please open an issue on the Kirikae GitHub repository.

---

# プライバシーポリシー — Kirikae

*最終更新日: 2026-12-04*

## 概要

**Kirikae** は、Chrome のタブを最近使った順にサムネイル付きの一覧から切り替える拡張機能です。Kirikae の処理はすべて端末内（ローカル）で完結します。外部への通信、利用状況の収集（アナリティクス・テレメトリ）、広告表示、アカウント登録はいずれも行いません。

## ローカルで扱う情報

タブ切り替え機能を提供するため、Kirikae は以下の情報を端末内でのみ参照します。

1. **タブ情報（`tabs` 権限）**
   - 現在のウィンドウで開いているタブのタイトル、URL、固定状態、最終アクセス時刻を読み取り、一覧の作成・タブ切り替えを行います。
   - これらの情報を永続保存したり外部へ送信したりすることはありません。
2. **ブックマーク（`bookmarks` 権限）**
   - ブックマークバー直下の項目を端末内でのみ読み取り、ブックマーク一覧の表示およびタブの切り替え・新規タブでの表示を行います。
   - これらの情報を永続保存したり外部へ送信したりすることはありません。
3. **タブのサムネイル（全サイトへのアクセス権限・`storage` 権限）**
   - 表示中のタブの画面を撮影し、端末内で縮小したサムネイルを `chrome.storage.session`（メモリ上の一時領域）にのみ保存します。
   - 最大 60 件まで保持し、タブを閉じると削除され、Chrome を終了すると自動的に消去されます。
4. **サイトのアイコン（`favicon` 権限）**
   - Chrome 内のローカルキャッシュ（`/_favicon/`）からサイトのアイコンを表示します。
5. **ローカル診断ログ（`storage` 権限）**
   - 不具合調査のため、直近 50 回分の切り替え記録を `chrome.storage.local` の `diag` に保存します。
   - 記録するのは日時、URL のスキーム（`https`、`chrome` など）、内部の切り替え経路のみです。URL 全体、ドメイン名、ページタイトル、ページ内容は一切記録しません。
6. **キーボード入力と一覧表示（`scripting` 権限・コンテンツスクリプト）**
   - 通常の Web ページ（インストール前から開いていたタブを含む）に一覧表示用スクリプトを読み込みます。
   - 検知するのは `Ctrl`、`Esc`、`Enter`、矢印キーおよび一覧上のマウス操作のみです。ページの本文、フォーム入力内容、Cookie、パスワード等を読むことはありません。

## 第三者提供・データ送信

Kirikae は、開発者およびいかなる第三者に対してもユーザーデータの収集、送信、販売、共有を行いません。

## Chrome ウェブストア ユーザーデータポリシーへの準拠

Kirikae による Google API からの情報利用は、限定的使用（Limited Use）の要件を含め、[Chrome ウェブストアのユーザーデータポリシー](https://developer.chrome.com/docs/webstore/program-policies/)に準拠します。

## お問い合わせ

本プライバシーポリシーに関するご質問は、Kirikae の GitHub リポジトリの Issue よりご連絡ください。
