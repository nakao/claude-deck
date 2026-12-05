# Claude Deck — Claude Code を Stream Deck で見る

Claude Code のエージェント状態(実行中 / 許可待ち / 入力待ち / 応答あり)とセッション統計(コスト・コンテキスト使用率・レート制限など)を、Stream Deck のキーと Stream Deck + のダイヤル(タッチストリップ)に表示するプラグインです。キーを押すと、Claude デスクトップアプリでそのセッションを開きます。

![キーの表示例](docs/images/preview-keys.png)

> Shows Claude Code agent state and session stats on Stream Deck keys and Stream Deck + dials. Press a key to jump to that session in the Claude desktop app. English summary at the bottom.

## できること

| アクション | 表示 | 操作 |
| --- | --- | --- |
| **Claude 状態** (キー) | セッション名、状態(色分け)、経過時間 / 実行中のツール。許可待ち・入力待ちは点滅、未読の応答は右上に ● | 押す: Claude アプリでそのセッションを開き、既読にする(設定でブラウザの状態ページにも変えられます) |
| **Claude 許可/拒否** (キー) | 許可待ちのときだけ点灯し、待っているコマンドを表示。設定で「許可」か「拒否」、長押し必須かを選ぶ | 押す: Claude Code に許可(または拒否)を返す。画面のダイアログで先に答えた場合はそちらが優先 |
| **Claude 統計** (キー) | コスト / コンテキスト使用率 / 5時間・7日レート制限 / トークン / 変更行数 / 経過時間 のどれか 1 つ | 押す: 表示項目を切り替え |
| **Claude ダイヤル** (Stream Deck +) | タッチストリップにセッション名・状態アイコン・統計値・使用率バー。許可待ちのときは許可を求めている内容 | 回す: 統計切替 / 押す: セッションを開く(許可待ちなら**許可**) / タップ: 表示セッション切替 / 長くタッチ: 許可待ちなら**拒否** |

状態キーとダイヤルを押すと(設定「押したとき」の既定)、Claude デスクトップアプリの Code タブでそのセッションを開きます。アプリ内部のリンク(`claude://code/continue?session=…`)とセッションファイルを使っているため、アプリの更新で動かなくなる可能性があります。ターミナル版のセッションではアプリを前面に出すだけ、アプリが見つからないときはブラウザで開きます。

権限モードが auto などのときは、状態キーの左上に `AUTO` などと表示します(このモードでは許可を聞かれないので、許可キーは点灯しません)。

状態の色: 待機中=グレー、実行中=青、許可待ち=オレンジ、入力待ち=黄、応答あり=緑、エラー=赤。

複数の Claude Code を同時に動かしているときは、キーの設定で対象のセッションを選べます。
- 「自動」: いちばん対応が必要なもの(許可待ち > 未読の応答 > 実行中)
- 「n 番目」: 開始順
- 「名前で指定」: フォルダ名かセッション名(/rename した名前や自動タイトル)にその文字を含むもの。こちらが優先されます。
- 「全体」(統計キーとダイヤル): 一覧にある全セッションの合計(コスト・トークン・変更行数は合計、コンテキストは最大値)。「名前で指定」と組み合わせるとそのプロジェクトだけの合計になります。

ダイヤルにも同じ設定があります。


## 仕組み

```
Claude Code ──(HTTP フック: 状態イベント)──▶ ┐
            ──(statusline ブリッジ: 統計)──▶ ├─ プラグイン内のローカルサーバー 127.0.0.1:39217 ─▶ キー / ダイヤル
                                             ┘                              └─▶ ブラウザの状態ページ
```

- **状態**: Claude Code の [hooks](https://code.claude.com/docs/en/hooks) (`UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `Notification`, `Stop` など) を `"type": "http"` でプラグインに送ります。Claude Code はイベントの JSON を丸ごと送ってくるため、プロンプト・応答・ツールの実行結果の本文は、プラグインが受け取った時点で捨てています(メモリにもファイルにも残さず、表示もしません)。残すのは状態、ツール名、許可待ちの内容(実行しようとしているコマンドやファイル名)、統計だけです。
- **統計(デスクトップアプリ)**: Claude デスクトップアプリの Code にはステータスラインが無いため、フックで分かる会話ログ (transcript) からトークン数・コンテキスト使用率を読み、コストは API 定価で概算します(ビューアでは「推定」と表示)。レート制限は表示されません。
- **統計(ターミナル)**: Claude Code の [status line](https://code.claude.com/docs/en/statusline) に渡される JSON (コスト、コンテキスト、レート制限) を、同梱のブリッジスクリプトがプラグインへ転送します。既存のステータスラインはそのまま表示されます(`--chain`)。
- プラグインは何も判断を返しません(常に空の 204)。Claude Code の動作は変わらず、プラグインが起動していなくてもエラーにならず続行します。

- プラグインは外部と通信しません。通信先は自分の PC (127.0.0.1) だけで、設定画面の部品も同梱しています。

詳しくは [docs/design.md](docs/design.md)。

## 必要なもの

- Stream Deck アプリ 7.1 以上 (Windows 10+ / macOS 12+)。Stream Deck + があるとダイヤルも使えます
- Claude Code (HTTP フックに対応したバージョン。ターミナル版・Claude デスクトップアプリの Code のどちらでも可)
- Node.js のインストールは不要です(プラグインは Stream Deck 同梱の Node.js で動きます)

## インストール

### 1. プラグインを入れる

[`release/dev.elgate.claude-code.streamDeckPlugin`](release/dev.elgate.claude-code.streamDeckPlugin) を開いて「Download raw file」でダウンロードし、ダブルクリックします。Stream Deck アプリにインストール確認が出るので「インストール」を押します。

### 2. Claude Code に設定を追加する

ブラウザで **http://127.0.0.1:39217/setup** を開き、「設定を追加する」を押します。

![セットアップ画面](docs/images/setup.png)

- `~/.claude/settings.json` (Windows は `%USERPROFILE%\.claude\settings.json`) にフックを追加します。今ある設定は残り、元のファイルは同じフォルダにバックアップされます。
- ターミナル版の Claude Code を使っているなら「ステータスラインも使う」にチェックすると、正確なコストとレート制限が表示されます。今使っているステータスラインはそのまま表示されます。
- 元に戻すときは同じ画面の「設定を外す」。

### 3. 確認

Claude Code を開き直してプロンプトを送ると、キーが青(実行中)→ 緑(応答あり)に変わります。
キーをレイアウトに置くには、Stream Deck アプリの右側の一覧から「Claude Deck」カテゴリのアクションをドラッグします。
`http://127.0.0.1:39217/` を開くと全セッションの一覧が見られます。

### コマンドで設定する場合

Node.js があれば、プラグインフォルダ内のスクリプトでも同じ設定ができます。

```bash
# Windows: cd "%APPDATA%\Elgato\StreamDeck\Plugins\dev.elgate.claude-code.sdPlugin\bridge"
# macOS:   cd ~/Library/Application\ Support/com.elgato.StreamDeck/Plugins/dev.elgate.claude-code.sdPlugin/bridge
node setup.mjs                 # 変更内容を表示するだけ
node setup.mjs --apply         # 書き込む
node setup.mjs --uninstall --apply
```

オプション: `--no-statusline`、`--port 40000`(プラグイン側は環境変数 `CLAUDE_DECK_PORT`)。手で設定する場合は [docs/settings-example.json](docs/settings-example.json) を参考にしてください。

### ソースからビルド

```bash
npm install
npm run build
npx streamdeck link dev.elgate.claude-code.sdPlugin   # 開発用にリンク
```

## セキュリティ

- サーバーは 127.0.0.1 だけで待ち受け、Host ヘッダーを検査します(DNS リバインディング対策)。他のサイトからの POST は Origin で拒否し、セットアップの API は独自ヘッダーも必須です。
- 状態ページには Content-Security-Policy を付け、自前のスクリプト以外は動かず、外部にも通信できないようにしています。
- Claude Code への「許可」は Stream Deck のキー / ダイヤルからだけ返せます。HTTP の API では許可できないので、同じ PC の他のプログラムや Claude 自身が許可を押すことはできません。
- プロンプト・応答・ツールの実行結果は、受け取った時点で捨てます。会話ログ (transcript) からは使用量とタイトルだけを読みます。
- 問題を見つけたら、公開の Issue ではなく GitHub の Security タブ(Private vulnerability reporting)から知らせてください。

## 開発

```bash
npm test          # ユニット / HTTP テスト
npm run build     # bin/plugin.js を生成
npm run mock      # 実機なしで疑似 Stream Deck に接続し、キー画像を mock-output/ に出力
npm run watch     # 変更を監視してプラグインを再起動 (要 Stream Deck アプリ)
npm run validate  # manifest / layout の検証
npm run pack      # .streamDeckPlugin を dist/ に作成
```

## 制限と今後

- 許可/拒否キーは、許可リクエストのフックを最大 10 分間保留して答えを待ちます。Claude デスクトップアプリではダイアログと並行して待つので、どちらで答えてもかまいません。ターミナル版で、保留中にダイアログが遅れて表示されるかどうかはまだ確認していません。
- 返信(テキスト入力)は Claude Code の画面で行います。
- ターミナルを閉じて `SessionEnd` が届かなかったセッションは、12 時間更新がないと消えます。
- サブエージェント内のフックはメインの状態を変えません。
- Claude Code を WSL で動かし Stream Deck が Windows 側にある場合、WSL から `127.0.0.1` で Windows に届く設定(mirrored networking)が必要です。

## English

Claude Deck is a Stream Deck plugin for [Claude Code](https://code.claude.com/). It works with the terminal CLI and with Claude Code in the Claude desktop app.

**What it does**

- **Claude Status** key: session name and agent state (idle / running / waiting for permission / waiting for input / response ready / error), color coded, with an unread dot. Press to open the session in the Claude desktop app (or a local status page in your browser). Prompt and response text is never kept.
- **Claude Allow/Deny** key: lights up while Claude waits for permission and shows the command. Press to allow (or deny) from Stream Deck. Optional long-press.
- **Claude Stats** key: cost, context %, 5h / 7d rate limits, context tokens, lines changed or duration. Press to cycle.
- **Claude Dial** (Stream Deck +): state and stats on the touch strip. Rotate = stat, push = open the session (or **allow** while waiting for permission), tap = next session, long touch = **deny**.
- Each key / dial can follow the most urgent session, the Nth session, sessions whose folder or name contains some text, or (stats and dial) the totals of all sessions.

**Install**

1. Download [`release/dev.elgate.claude-code.streamDeckPlugin`](release/dev.elgate.claude-code.streamDeckPlugin) and double-click it.
2. Open **http://127.0.0.1:39217/setup** and press the green button. It adds `"type": "http"` hooks to `~/.claude/settings.json` (a backup is kept; your other settings stay). Tick the status line option if you use the terminal CLI, to get exact cost and rate limits; your own status line keeps working.
3. Restart Claude Code and send a prompt. Drag the "Claude Deck" actions onto your Stream Deck.

No Node.js install is needed. Without a status line (desktop app), cost is estimated from the transcript at API list prices. The plugin only listens on 127.0.0.1 and never changes Claude Code's behaviour unless you press allow / deny.

## Contributing

個人用に作ったものを公開しています。Pull Request や機能の要望は受け付けていません。自由に fork して使ってください。
This is a personal project shared as-is. Pull requests and feature requests are not accepted; feel free to fork.

## License

MIT
