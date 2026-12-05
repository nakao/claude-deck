#!/usr/bin/env node
// Development harness: runs the built plugin against a fake Stream Deck app (no hardware needed),
// replays a Claude Code session through the plugin's HTTP hook endpoint, and saves what the
// plugin draws on keys / the touch strip into an output folder.
//
//   npm run build && node scripts/mock-streamdeck.mjs [outDir]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { WebSocketServer } from "ws";

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const outDir = path.resolve(process.argv[2] ?? path.join(root, "mock-output"));
fs.mkdirSync(outDir, { recursive: true });

const wsPort = 28000 + Math.floor(Math.random() * 1000);
const httpPort = 39000 + Math.floor(Math.random() * 1000);
const UUID = "dev.elgate.claude-code";
const wss = new WebSocketServer({ port: wsPort, host: "127.0.0.1" });

const received = [];
let socket;
const connected = new Promise((resolve) => {
	wss.on("connection", (ws) => {
		socket = ws;
		ws.on("message", (data) => {
			const msg = JSON.parse(String(data));
			received.push(msg);
			if (msg.event === "registerPlugin") resolve();
		});
	});
});

const info = {
	application: { font: "", language: "ja", platform: "windows", platformVersion: "10", version: "7.1.0.0" },
	plugin: { uuid: UUID, version: "0.1.0.0" },
	devicePixelRatio: 2,
	colors: {},
	devices: [{ id: "dev1", name: "Stream Deck +", size: { columns: 4, rows: 2 }, type: 7 }],
};
const plugin = spawn(
	process.execPath,
	[path.join(root, `${UUID}.sdPlugin/bin/plugin.js`), "-port", String(wsPort), "-pluginUUID", UUID, "-registerEvent", "registerPlugin", "-info", JSON.stringify(info)],
	{ cwd: path.join(root, `${UUID}.sdPlugin`), env: { ...process.env, CLAUDE_DECK_PORT: String(httpPort) }, stdio: ["ignore", "inherit", "inherit"] },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (m) => socket.send(JSON.stringify(m));
const appear = (context, actionId, controller, settings, column) =>
	send({
		event: "willAppear",
		action: `${UUID}.${actionId}`,
		context,
		device: "dev1",
		payload: { controller, coordinates: { column, row: 0 }, isInMultiAction: false, settings, state: 0 },
	});
const hook = (body) =>
	fetch(`http://127.0.0.1:${httpPort}/hook`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.status);
const status = (body) =>
	fetch(`http://127.0.0.1:${httpPort}/statusline`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.status);

function snapshot(step) {
	const last = {};
	for (const m of received) if (["setImage", "setFeedback"].includes(m.event)) last[`${m.context}.${m.event}`] = m;
	for (const [k, m] of Object.entries(last)) {
		if (m.event === "setImage") {
			const svg = decodeURIComponent(m.payload.image.replace(/^data:image\/svg\+xml;charset=utf8,/, ""));
			fs.writeFileSync(path.join(outDir, `${step}-${m.context}.svg`), svg);
		} else {
			const fb = { ...m.payload, icon: m.payload.icon ? "(svg)" : undefined };
			fs.writeFileSync(path.join(outDir, `${step}-${m.context}.feedback.json`), JSON.stringify(fb, null, 2));
			if (m.payload.icon) fs.writeFileSync(path.join(outDir, `${step}-${m.context}.icon.svg`), decodeURIComponent(m.payload.icon.replace(/^data:image\/svg\+xml;charset=utf8,/, "")));
		}
		void k;
	}
	console.log(`[mock] ${step}: ${Object.keys(last).length} surfaces`);
}

try {
	await Promise.race([connected, sleep(10000).then(() => Promise.reject(new Error("plugin did not register")))]);
	appear("key-status", "status", "Keypad", {}, 0);
	appear("key-cost", "stat", "Keypad", { metric: "cost" }, 1);
	appear("key-ctx", "stat", "Keypad", { metric: "context" }, 2);
	appear("key-allow", "decide", "Keypad", { decision: "allow" }, 3);
	appear("dial-1", "dial", "Encoder", {}, 0);
	await sleep(800);
	snapshot("0-empty");

	// fake transcript (used when no status line is configured, e.g. the Claude desktop app)
	const transcript = path.join(outDir, "transcript.jsonl");
	fs.writeFileSync(
		transcript,
		JSON.stringify({ type: "assistant", message: { id: "m1", model: "claude-opus-5-5", usage: { input_tokens: 12, cache_creation_input_tokens: 24000, cache_read_input_tokens: 90000, output_tokens: 1800 } } }) + "\n",
	);
	const s = { permission_mode: process.env.MOCK_MODE ?? "default", session_id: "demo-1", cwd: "C:\\Users\\me\\code\\elgate", transcript_path: transcript };
	await hook({ ...s, hook_event_name: "SessionStart", source: "startup" });
	if (!process.env.MOCK_NO_STATUSLINE) await status({
		session_id: "demo-1",
		session_name: "Stream Deck plugin",
		model: { display_name: "Opus" },
		cost: { total_cost_usd: 1.23, total_duration_ms: 754000, total_lines_added: 120, total_lines_removed: 8 },
		context_window: { used_percentage: 64, total_input_tokens: 128000, total_output_tokens: 5200, context_window_size: 200000 },
		rate_limits: { five_hour: { used_percentage: 31 }, seven_day: { used_percentage: 12 } },
	});
	await hook({ ...s, hook_event_name: "UserPromptSubmit", prompt: "テストを直して" });
	await hook({ ...s, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "npm test" } });
	await sleep(1200);
	snapshot("1-running");

	// the plugin holds this request until a key answers it
	const held = fetch(`http://127.0.0.1:${httpPort}/hook`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ ...s, hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "git push origin main" } }),
	});
	await sleep(1200);
	snapshot("2-permission");
	if (process.env.MOCK_DIAL_ALLOW) send({ event: "dialDown", action: `${UUID}.dial`, context: "dial-1", device: "dev1", payload: { controller: "Encoder", coordinates: { column: 0, row: 0 }, settings: {} } });
	else send({ event: "keyDown", action: `${UUID}.decide`, context: "key-allow", device: "dev1", payload: { coordinates: { column: 3, row: 0 }, isInMultiAction: false, settings: { decision: "allow" }, state: 0 } });
	const answer = await held;
	console.log("[mock] permission answer:", answer.status, await answer.text());
	console.log("[mock] key feedback:", received.filter((m) => ["showOk", "showAlert"].includes(m.event)).map((m) => `${m.context}:${m.event}`));

	await hook({ ...s, hook_event_name: "PostToolUse", tool_name: "Bash" });
	await hook({ ...s, hook_event_name: "Stop", last_assistant_message: "## 完了\n\nテストを修正しました。\n\n```bash\nnpm test\n```\nすべて通過しています。" });
	await sleep(800);
	snapshot("3-done");

	// press the status key → plugin asks Stream Deck to open the viewer URL
	send({ event: "keyDown", action: `${UUID}.status`, context: "key-status", device: "dev1", payload: { coordinates: { column: 0, row: 0 }, isInMultiAction: false, settings: {}, state: 0 } });
	send({ event: "dialRotate", action: `${UUID}.dial`, context: "dial-1", device: "dev1", payload: { controller: "Encoder", coordinates: { column: 0, row: 0 }, settings: {}, ticks: 1, pressed: false } });
	await sleep(800);
	snapshot("4-after-press");
	const opened = received.filter((m) => m.event === "openUrl").map((m) => m.payload.url);
	console.log("[mock] openUrl:", opened);
	const html = await (await fetch(opened[0])).text();
	fs.writeFileSync(path.join(outDir, "viewer.html"), html);
	const sessions = await (await fetch(`http://127.0.0.1:${httpPort}/api/sessions`)).json();
	fs.writeFileSync(path.join(outDir, "sessions.json"), JSON.stringify(sessions, null, 2));
	console.log("[mock] state:", sessions.map((x) => `${x.project}:${x.state}:unread=${x.unread}`));
	console.log("[mock] layouts:", received.filter((m) => m.event === "setFeedbackLayout").map((m) => m.payload.layout));
	console.log(`[mock] viewer url (while running): http://127.0.0.1:${httpPort}/`);
	if (process.env.MOCK_KEEP) await sleep(Number(process.env.MOCK_KEEP));
} finally {
	plugin.kill();
	wss.close();
}
