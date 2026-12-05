/**
 * Self-contained HTML page that shows Claude Code sessions. Polls /api/sessions every 1.5 s.
 * If `focusId` is given, that session is shown expanded at the top and marked as read.
 */
export function viewerHtml(focusId?: string): string {
	return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Claude Deck</title>
<style>
:root{color-scheme:dark;--bg:#0f1115;--card:#181b22;--muted:#8b93a1;--line:#2a2f3a}
*{box-sizing:border-box}body{margin:0;font:14px/1.6 "Segoe UI","Hiragino Sans","Yu Gothic",system-ui,sans-serif;background:var(--bg);color:#e6e8ec}
header{padding:14px 20px;border-bottom:1px solid var(--line);display:flex;gap:12px;align-items:center}
header h1{font-size:16px;margin:0}header a{color:var(--muted);text-decoration:none}
main{padding:16px 20px;display:grid;gap:14px;max-width:1100px;margin:0 auto}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
.card.focus{border-color:#4c8dff}
.top{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.badge{padding:2px 10px;border-radius:999px;font-weight:700;font-size:12px;color:#fff}
.name{font-weight:700;font-size:15px}.muted{color:var(--muted);font-size:12px}
.stats{display:flex;gap:14px;flex-wrap:wrap;margin-top:8px;font-size:12px;color:var(--muted)}
.stats b{color:#e6e8ec}
h3{font-size:12px;color:var(--muted);margin:14px 0 4px;text-transform:uppercase;letter-spacing:.05em}
.box{background:#0b0d11;border:1px solid var(--line);border-radius:8px;padding:10px 12px;white-space:pre-wrap;word-break:break-word;max-height:60vh;overflow:auto}
.box.pending{border-color:#c25e00}
pre.code{background:#000;padding:8px;border-radius:6px;overflow:auto;white-space:pre}
code{background:#000;padding:0 4px;border-radius:4px}
.rm{margin-left:auto;background:none;border:1px solid var(--line);color:var(--muted);border-radius:6px;cursor:pointer}.rm:hover{color:#fff}
.decide{display:flex;gap:10px;margin-top:10px}.decide button{flex:1;padding:12px;border:0;border-radius:8px;font-size:16px;font-weight:700;color:#fff;cursor:pointer}.ok{background:#1e7a3c}.ng{background:#a11d2b}
.empty{color:var(--muted);text-align:center;padding:40px}
</style></head>
<body><header><h1>Claude Deck</h1><a href="/">すべてのセッション</a><a href="/setup">セットアップ</a><span class="muted" id="upd"></span></header>
<main id="root"><div class="empty">読み込み中…</div></main>
<script>
const FOCUS=${JSON.stringify(focusId ?? null)};
const STYLE={idle:["#555","待機中"],running:["#1f4f99","実行中"],permission:["#c25e00","許可待ち"],input:["#b8860b","入力待ち"],done:["#1e7a3c","応答あり"],error:["#a11d2b","エラー"]};
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function md(s){let out="",parts=String(s??"").split(/\`\`\`[^\\n]*\\n?/);parts.forEach((p,i)=>{out+=i%2?'<pre class="code">'+esc(p)+'</pre>':esc(p).replace(/^#{1,6} (.+)$/gm,"<b style=\\"font-size:1.1em\\">$1</b>").replace(/\`([^\`\\n]+)\`/g,"<code>$1</code>").replace(/\\*\\*([^*\\n]+)\\*\\*/g,"<b>$1</b>")});return out}
const pct=v=>v==null?"–":Math.round(v)+"%";
const cost=v=>v==null?"–":"$"+v.toFixed(2);
const ago=t=>{const s=Math.floor((Date.now()-t)/1000);return s<60?s+"秒前":s<3600?Math.floor(s/60)+"分前":Math.floor(s/3600)+"時間前"};
let marked=false,last="";
function card(s,focus){const [c,l]=STYLE[s.state]||["#555",s.state];const st=s.stats||{};
return '<section class="card'+(focus?' focus':'')+'"><div class="top"><span class="badge" style="background:'+c+'">'+l+(s.unread?" ●":"")+'</span><span class="name">'+esc(s.name||s.project)+'</span><span class="muted">'+esc(s.cwd||"")+'</span><span class="muted">更新 '+ago(s.updatedAt)+'</span>'+(focus?'':'<a class="muted" href="/s/'+encodeURIComponent(s.id)+'">開く →</a>')+'<button class="rm" data-id="'+esc(s.id)+'" title="一覧から消す">✕</button></div>'
+'<div class="stats">'+(s.permissionMode&&s.permissionMode!=="default"?'<span>Mode <b>'+esc(s.permissionMode)+'</b></span>':'')+(s.statsSource==="transcript"?'<span title="会話ログから推定 (API 定価で計算)">推定</span>':'')+'<span>Model <b>'+esc(st.model||"–")+'</b></span><span>Cost <b>'+cost(st.costUsd)+'</b></span><span>Context <b>'+pct(st.contextUsedPct)+'</b></span><span>5h <b>'+pct(st.fiveHourPct)+'</b></span><span>7d <b>'+pct(st.sevenDayPct)+'</b></span><span>Lines <b>+'+(st.linesAdded??0)+'/-'+(st.linesRemoved??0)+'</b></span>'+(s.currentTool?'<span>Tool <b>'+esc(s.currentTool)+'</b></span>':'')+'</div>'
+(s.pending?'<h3>Claude が待っていること</h3><div class="box pending">'+esc(s.pending)+'</div>':'')
+(s.awaitingDecision?'<div class="decide"><button class="ok" data-d="allow" data-id="'+esc(s.id)+'">許可する</button><button class="ng" data-d="deny" data-id="'+esc(s.id)+'">拒否する</button></div>':'')
+(focus||s.unread?(s.lastPrompt?'<h3>最後の指示</h3><div class="box">'+esc(s.lastPrompt)+'</div>':'')+(s.lastResponse?'<h3>最後の応答</h3><div class="box">'+md(s.lastResponse)+'</div>':''):'')
+'</section>'}
async function tick(){try{const r=await fetch("/api/sessions",{cache:"no-store"});const txt=await r.text();document.getElementById("upd").textContent="更新 "+new Date().toLocaleTimeString();if(txt===last)return;last=txt;const list=JSON.parse(txt);
let html="";const f=FOCUS&&list.find(s=>s.id===FOCUS);
if(FOCUS&&!f)html+='<div class="empty">このセッションは終了しました。</div>';
if(f){html+=card(f,true);if(f.unread&&!marked){marked=true;fetch("/api/read/"+encodeURIComponent(f.id),{method:"POST"})}}
const others=list.filter(s=>s.id!==FOCUS).sort((a,b)=>b.updatedAt-a.updatedAt);
if(!FOCUS&&list.length){const sum=k=>list.reduce((a,s)=>a+((s.stats||{})[k]||0),0);const cnt=st=>list.filter(s=>s.state===st).length;html+='<section class="card"><div class="stats"><span><b>全体 '+list.length+'件</b></span><span>Cost <b>'+cost(sum("costUsd"))+'</b></span><span>実行中 <b>'+cnt("running")+'</b></span><span>許可待ち <b>'+cnt("permission")+'</b></span><span>応答あり <b>'+cnt("done")+'</b></span><span>Lines <b>+'+sum("linesAdded")+'/-'+sum("linesRemoved")+'</b></span></div></section>'}
if(!f&&!others.length)html+='<div class="empty">Claude Code のセッションはまだありません。<br><a href="/setup">セットアップ</a>で Claude Code に設定を追加してから、Claude Code を開き直してください。</div>';
html+=others.map(s=>card(s,false)).join("");
const keep=window.scrollY;document.getElementById("root").innerHTML=html;window.scrollTo(0,keep);}catch(e){document.getElementById("upd").textContent="プラグインに接続できません"}}
document.addEventListener("click",async e=>{const d=e.target.closest(".decide button");if(d){d.disabled=true;await fetch("/api/decide/"+encodeURIComponent(d.dataset.id)+"?behavior="+d.dataset.d,{method:"POST"});last="";tick();return}const b=e.target.closest(".rm");if(!b)return;await fetch("/api/remove/"+encodeURIComponent(b.dataset.id),{method:"POST"});last="";tick()});
tick();setInterval(tick,1500);
</script></body></html>`;
}
