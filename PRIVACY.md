# プライバシーポリシー / Privacy Policy

**Kick ニコ生風弾幕**（Chrome 拡張機能）

最終更新日：2026 年 12 月 25 日

---

## 日本語

### 収集する情報

本拡張機能は、ユーザーの個人情報を**一切収集しません**。また、外部のサーバー（開発者のサーバーや第三者のサービスを含む）にデータを送信することもありません。

- ログイン情報、Cookie、Kick のアカウント情報は読み取りません
- 閲覧履歴やほかのウェブサイトの内容にはアクセスしません
- アクセス解析、広告、トラッキングのコードは含まれていません

### 拡張機能が行う通信

本拡張機能は kick.com の配信ページでのみ動作し、弾幕を表示するために次の Kick の公開サービスとだけ通信します。

- チャンネルとチャットルームの ID、録画の開始時刻の取得（`kick.com`）
- 公開チャットの受信、録画のチャット履歴の取得（`web.kick.com`、`realtime.*.platform.kick.com`）
- エモート画像の取得（`files.kick.com`）

受け取ったチャットは、その場で動画の上に表示するだけで、保存も転送もしません。

人像モードをオンにした場合、配信映像のフレームを端末内だけで人物切り抜きに使います。切り抜き処理に使う MediaPipe のプログラムとモデルは拡張機能に同梱されており、映像フレームや切り抜き結果を外部サーバーへ送ることはありません。

### 端末に保存する情報

弾幕のオン／オフ、人像モード、背景の選択、フォント、サイズ、速度、不透明度、エモートの表示方法、落とすキーワードなどの**表示設定**を `chrome.storage.sync` に保存します。カスタム背景画像は端末内の `chrome.storage.local` にだけ保存し、同期しません。Chrome の同期をオンにしている場合、同期対象の設定は同じ Google アカウントでログインしているほかの Chrome にも同期されますが、開発者がこの情報を見ることはできません。

### 第三者への提供

ユーザーデータを収集しないため、第三者への販売・譲渡・共有は行いません。

### お問い合わせ

ご質問は GitHub の Issues からお寄せください：
https://github.com/ssdhwww/kick-nico-danmaku-ext/issues

本拡張機能は非公式のものであり、Kick およびニコニコ（株式会社ドワンゴ）とは一切関係ありません。

---

## English

### Information we collect

This extension does **not collect any personal information**, and it does not send any data to external servers (including the developer's servers or any third-party service).

- It does not read login credentials, cookies, or Kick account information
- It does not access browsing history or the content of other websites
- It contains no analytics, advertising, or tracking code

### Network requests made by the extension

The extension runs only on kick.com channel pages. To display the comments, it talks only to these public Kick services:

- Looking up the channel and chatroom IDs and a recording's start time (`kick.com`)
- Receiving the public chat and a recording's chat history (`web.kick.com`, `realtime.*.platform.kick.com`)
- Loading emote images (`files.kick.com`)

Chat messages are displayed over the video as they arrive and are never stored or forwarded.

If you turn on Portrait Mode, video frames are segmented on your device only. The MediaPipe runtime and model are bundled with the extension; frames and masks are never uploaded.

### Information stored on your device

Your **display settings** (danmaku on/off, Portrait Mode, background choice, font, size, speed, opacity, emote mode, falling keywords, and similar) are saved in `chrome.storage.sync`. A custom background image is stored only in `chrome.storage.local` on this device and is not synced. If Chrome sync is on, synced settings copy to your other Chrome browsers signed in to the same Google account; the developer cannot see them.

### Sharing with third parties

Because no user data is collected, none is sold, transferred, or shared with third parties.

### Contact

Please open an issue on GitHub:
https://github.com/ssdhwww/kick-nico-danmaku-ext/issues

This is an unofficial extension and is not affiliated with Kick or niconico (DWANGO Co., Ltd.).
