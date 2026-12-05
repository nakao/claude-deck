# Claude Deck — Claude Code を Stream Deck で見る

Claude Code のエージェント状態(実行中 / 許可待ち / 入力待ち / 応答あり)とセッション統計(コスト・コンテキスト使用率・レート制限など)を、Stream Deck のキーと Stream Deck + のダイヤル(タッチストリップ)に表示するプラグインです。キーを押すと、Claude が待っている内容や最後の応答をブラウザで確認できます。

> Shows Claude Code agent state and session stats on Stream Deck keys and Stream Deck + dials. Press a key to read what Claude is waiting for or its last response. English summary at the bottom.

## できること

| アクション | 表示 | 操作 |
| --- | --- | --- |
| **Claude 状態** (キー) | セッション名、状態(色分け)、経過時間 / 実行中のツール。許可待ち・入力待ちは点滅、未読の応答は右上に ● | 押す: そのセッションの「待っている内容 / 最後の指示 / 最後の応答」をブラウザで開き、既読にする |
| **Claude 許可/拒否** (キー) | 許可待ちのときだけ点灯し、待っているコマンドを表示。設定で「許可」か「拒否」、長押し必須かを選ぶ | 押す: Claude Code に許可(または拒否)を返す。画面のダイアログで先に答えた場合はそちらが優先 |
| **Claude 統計** (キー) | コスト / コンテキスト使用率 / 5時間・7日レート制限 / トークン / 変更行数 / 経過時間 のどれか 1 つ | 押す: 表示項目を切り替え |
| **Claude ダイヤル** (Stream Deck +) | タッチストリップにセッション名・状態アイコン・統計値・使用率バー。許可待ちのときは許可を求めている内容 | 回す: 統計切替 / 押す: 応答を開く(許可待ちなら**許可**) / タップ: 表示セッション切替 / 長くタッチ: 許可待ちなら**拒否** |

権限モードが auto などのときは、状態キーの左上に `AUTO` などと表示します(このモードでは許可を聞かれないので、許可キーは点灯しません)。

状態の色: 待機中=グレー、実行中=青、許可待ち=オレンジ、入力待ち=黄、応答あり=緑、エラー=赤。

複数の Claude Code を同時に動かしているときは、キーの設定で対象のセッションを選べます。
- 「自動」: いちばん対応が必要なもの(許可待ち > 未読の応答 > 実行中)
- 「n 番目」: 開始順
- 「名前で指定」: フォルダ名かセッション名(/rename した名前や自動タイトル)にその文字を含むもの。こちらが優先されます。ダイヤルにも同じ設定があります。

## 仕組み

```
Claude Code ──(HTTP フック: 状態イベント)──▶ ┐
            ──(statusline ブリッジ: 統計)──▶ ├─ プラグイン内のローカルサーバー 127.0.0.1:39217 ─▶ キー / ダイヤル
                                             ┘                              └─▶ ブラウザの応答ビューア
```

- **状態**: Claude Code の [hooks](https://code.claude.com/docs/en/hooks) (`UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `Notification`, `Stop` など) を `"type": "http"` でプラグインに送ります。`Stop` フックの `last_assistant_message` に最後の応答が入っています。
- **統計(デスクトップアプリ)**: Claude デスクトップアプリの Code にはステータスラインが無いため、フックで分かる会話ログ (transcript) からトークン数・コンテキスト使用率を読み、コストは API 定価で概算します(ビューアでは「推定」と表示)。レート制限は表示されません。
- **統計(ターミナル)**: Claude Code の [status line](https://code.claude.com/docs/en/statusline) に渡される JSON (コスト、コンテキスト、レート制限) を、同梱のブリッジスクリプトがプラグインへ転送します。既存のステータスラインはそのまま表示されます(`--chain`)。
- プラグインは何も判断を返しません(常に空の 204)。Claude Code の動作は変わらず、プラグインが起動していなくてもエラーにならず続行します。

詳しくは [docs/design.md](docs/design.md)。

## 必要なもの

- Stream Deck アプリ 7.1 以上 (Windows 10+ / macOS 12+)。Stream Deck + があるとダイヤルも使えます
- Claude Code (HTTP フックに対応したバージョン)
- Node.js 20 以上が `PATH` にあること(セットアップスクリプトと、ターミナル版の統計ブリッジで使用)

## インストール

### 1. プラグイン

リリースの `dev.elgate.claude-code.streamDeckPlugin` をダブルクリック。
ソースから入れる場合:

```bash
npm install
npm run build
npx streamdeck link dev.elgate.claude-code.sdPlugin   # 開発用にリンク
```

### 2. Claude Code の設定

プラグインに同梱されているセットアップスクリプトで `~/.claude/settings.json` にフックとステータスラインを追加します。まずはドライランで変更内容を確認してください。

```bash
# Windows のプラグインフォルダ
cd "%APPDATA%\Elgato\StreamDeck\Plugins\dev.elgate.claude-code.sdPlugin\bridge"
# macOS: cd ~/Library/Application\ Support/com.elgato.StreamDeck/Plugins/dev.elgate.claude-code.sdPlugin/bridge

node setup.mjs            # 変更内容を表示するだけ
node setup.mjs --apply    # 書き込む(元ファイルはバックアップされます)
```

- 元に戻す: `node setup.mjs --uninstall --apply`
- ステータスラインに触れたくない: `--no-statusline`(状態表示は動きますが、統計は表示されません)
- ポートを変える: `--port 40000`(プラグイン側は環境変数 `CLAUDE_DECK_PORT`)

手で設定する場合は [docs/settings-example.json](docs/settings-example.json) を参考にしてください。

### 3. 確認

Claude Code を再起動してプロンプトを送ると、キーが青(実行中)→ 緑(応答あり)に変わります。
`http://127.0.0.1:39217/` を開くと全セッションの一覧が見られます。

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

## English summary

Claude Deck is a Stream Deck plugin for Claude Code. Claude Code hooks (`"type": "http"`) post agent events to a small server inside the plugin (`127.0.0.1:39217`), and a bundled status line bridge forwards session stats. Keys show the agent state (running / waiting for permission / waiting for input / response ready) and stats (cost, context %, 5h/7d rate limits, tokens, lines); pressing the state key opens the last response in your browser. On Stream Deck +, a dial shows state and stats on the touch strip. Run `node setup.mjs --apply` from the plugin's `bridge` folder to configure Claude Code.

## License

MIT
