/** /setup: adds Claude Deck's hooks to Claude Code from the browser (no Node.js or terminal needed). */
export function setupHtml(): string {
	return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>Claude Deck セットアップ</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--bg:#0f0f10;--card:#19191b;--line:#2c2c30;--muted:#9a9aa0;--fg:#eee}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 system-ui,-apple-system,"Segoe UI","Hiragino Sans","Meiryo",sans-serif}
header{display:flex;gap:16px;align-items:center;padding:14px 20px;border-bottom:1px solid var(--line)}h1{font-size:18px;margin:0}a{color:#8ab4ff}
main{max-width:760px;margin:0 auto;padding:20px}.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin-bottom:16px}
.ok{color:#3fb950}.ng{color:#f5a524}.muted{color:var(--muted)}code{background:#000;padding:0 4px;border-radius:4px;word-break:break-all}
button{padding:10px 16px;border:0;border-radius:8px;font-size:15px;font-weight:700;color:#fff;cursor:pointer;margin-right:8px}
.go{background:#1e7a3c}.rm{background:#444}button:disabled{opacity:.5;cursor:default}label{display:block;margin:10px 0}
#msg{white-space:pre-wrap}
</style></head><body>
<header><h1>Claude Deck セットアップ</h1><a href="/">セッション一覧</a></header>
<main>
<section class="card"><h2 style="margin-top:0;font-size:16px">Claude Code の設定</h2><div id="status" class="muted">確認中…</div></section>
<section class="card">
<p>Claude Code の設定ファイルに、Stream Deck へ状態を送る設定(フック)を追加します。今ある設定は残り、書き込む前のファイルはバックアップされます。</p>
<label><input type="checkbox" id="sl"> ステータスラインも使う(ターミナル版 Claude Code のみ。正確なコストとレート制限が出ます。今のステータスラインは残ります)</label>
<button class="go" id="install">設定を追加する</button><button class="rm" id="uninstall">設定を外す</button>
<p id="msg"></p>
<p class="muted">反映には Claude Code を開き直してください(新しいセッションから有効になります)。</p>
</section>
</main>
<script>
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function load(){const r=await fetch("/api/setup",{cache:"no-store"});const s=await r.json();
const ok=s.missingHooks.length===0&&s.hookPort===s.port;
document.getElementById("status").innerHTML='<div>設定ファイル: <code>'+esc(s.settingsPath)+'</code>'+(s.exists?'':' (まだありません)')+'</div>'
+(s.error?'<div class="ng">'+esc(s.error)+'</div>':'')
+'<div>フック: '+(ok?'<b class="ok">設定済み ✓</b>':s.hooks.length?'<b class="ng">一部だけ / ポートが違います。「設定を追加する」で直せます</b>':'<b class="ng">未設定</b>')+'</div>'
+'<div>ステータスライン: '+(s.statusLine?'<b class="ok">使用中</b>':'<span class="muted">使っていません</span>')+'</div>';
document.getElementById("sl").checked=s.statusLine;}
async function run(action){for(const b of document.querySelectorAll("button"))b.disabled=true;
try{const r=await fetch("/api/setup?action="+action+"&statusline="+(document.getElementById("sl").checked?1:0),{method:"POST",headers:{"X-Claude-Deck":"1"}});const j=await r.json();
document.getElementById("msg").textContent=j.error?"失敗しました: "+j.error:!j.changed?"変更はありませんでした。":(action==="install"?"設定を追加しました。":"設定を外しました。")+(j.backup?"\\nバックアップ: "+j.backup:"");}
catch(e){document.getElementById("msg").textContent="失敗しました: "+e}
for(const b of document.querySelectorAll("button"))b.disabled=false;load();}
document.getElementById("install").onclick=()=>run("install");
document.getElementById("uninstall").onclick=()=>{if(confirm("Claude Deck の設定を外しますか？"))run("uninstall")};
load();
</script></body></html>`;
}
