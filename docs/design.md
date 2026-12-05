# 設計メモ (v0.1)

## 目的

- Claude Code が「いま何をしているか」「自分の操作を待っているか」を、ターミナルを見なくても Stream Deck で分かるようにする。
- 待っているときはキーを押せば、Claude アプリのそのセッションへ移れる。
- コスト・コンテキスト使用率・レート制限などの統計をキー / Stream Deck + のタッチストリップに常時表示する。
- 他の人が使えるよう GitHub で公開する(Windows / macOS)。

## 状態と統計の取り方

| 欲しい情報 | 取得元 | 備考 |
| --- | --- | --- |
| 実行中 | `UserPromptSubmit`, `PreToolUse`, `PostToolUse` フック | `PreToolUse` の `tool_name` で実行中ツールを表示 |
| 許可待ち | `PermissionRequest` フック, `Notification` (`permission_prompt`) | `tool_input.command` などを「待っている内容」に表示 |
| 入力待ち | `Notification` (`agent_needs_input`, `elicitation_dialog`, `idle_prompt`) | `message` を表示 |
| 応答あり | `Stop` フック | 状態だけ使う。`last_assistant_message` などの本文は受信時に破棄 |
| エラー | `StopFailure` フック | API エラーでターンが終わったとき |
| 開始 / 終了 | `SessionStart`, `SessionEnd` | 終了したセッションは消す |
| コスト・コンテキスト・レート制限・行数 | status line の stdin JSON | `cost.*`, `context_window.used_percentage`, `rate_limits.five_hour/seven_day` など。フックには含まれない |

フックは `"type": "http"` を使い、プラグイン内のサーバー (127.0.0.1:39217) に直接 POST します。

- シェルスクリプトが不要なので Windows / macOS で同じ設定が使える。
- 接続できない場合は「ブロックしないエラー」になり、Claude Code はそのまま続行する(公式ドキュメント記載の既定動作)。
- プラグインは常に空の 204 を返す = 何の判断もしない。

統計だけは status line 経由でしか取れないため、Node 製の小さなブリッジ (`bridge/statusline.mjs`) を status line に設定し、JSON をプラグインに転送します。既存の status line コマンドは `--chain` で実行して出力をそのまま表示するので、ユーザーの見た目は変わりません。

### 検討して採らなかった案

- **transcript (JSONL) をプラグインが監視する**: 設定不要だが、形式が非公開で変わり得る・許可待ちが分からない・コストが計算できない。
- **command フックで状態ファイルを書く**: Windows でシェル差異が出る。HTTP フックの方が単純。
- **OpenTelemetry**: 統計は取れるが、状態(待ち)が取れず設定も重い。

## プラグイン構成

```
src/
  plugin.ts            起動: ストア復元、HTTP サーバー、アクション登録
  store.ts             セッション状態マシン(フック → 状態)と統計
  server.ts            127.0.0.1 の HTTP サーバー(/hook, /statusline, ビューア, API)
  viewer.ts            状態ページ HTML(1.5 秒ごとにポーリング)
  render.ts            キー画像(SVG)と表示用フォーマット
  context.ts           共有ストア、セッション選択、URL を開く
  actions/
    session-status.ts  状態キー
    session-stat.ts    統計キー
    session-dial.ts    Stream Deck + ダイヤル
dev.elgate.claude-code.sdPlugin/
  manifest.json, layouts/claude-dial.json, ui/*.html (設定画面), imgs/
  bridge/statusline.mjs  status line ブリッジ
  bridge/setup.mjs       settings.json へフック / status line を追加・削除
scripts/mock-streamdeck.mjs  実機なしで動作確認するための疑似 Stream Deck
```

- 使用 SDK: `@elgato/streamdeck` v3(Stream Deck 7.1 以上、プラグインの Node は 24)。
- 複数セッション: 「自動」= 許可待ち > 入力待ち > エラー > 未読の応答 > 実行中 > 待機 の優先順で 1 つ選ぶ。「n 番目」= 開始順。
- セッション状態は OS の一時フォルダに保存し、プラグイン再起動後も復元。12 時間更新のないセッションは削除。

## セキュリティ

- 127.0.0.1 のみで待ち受け。
- Host ヘッダーが `127.0.0.1:<port>` / `localhost:<port>` 以外は拒否(DNS リバインディング対策)。
- 他サイトの Origin からの POST は拒否(ブラウザ経由の偽イベント対策)。
- ビューアは同じ PC のローカルプロセスからは読めます(本文は保存しないので、出るのは状態・統計・許可待ちの内容だけ)。

## 今後の候補

1. ~~キーから許可/拒否~~ (v0.2 で実装): `PermissionRequest` の HTTP フックを最大 10 分保留し (フックの timeout は 660 秒)、キー / ダイヤルで `hookSpecificOutput.decision` を返す(v0.7.1 から HTTP 経由の許可は廃止: 同じPCのプログラムや Claude 自身が許可を押せないように)。同じセッションの別イベントが来たら「画面で答えた」とみなして保留を解除 (204)。長押し必須オプションあり。
2. **ターミナルへフォーカス**: キー押下でそのセッションのターミナルを前面に出す(OS ごとの実装が必要)。
3. **定型プロンプトキー**: `/compact`、「続けて」などをターミナルへ送る。
4. **Stream Deck マーケットプレイス公開**: アイコン整備、英語ローカライズ (i18n)。
