import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";

import { startServer } from "../src/server";
import { SessionStore } from "../src/store";

const store = new SessionStore();
let base = "";
let port = 0;
let server: ReturnType<typeof startServer>;

before(async () => {
	// pick a free port first, then start the real server on it (allowed Host headers depend on the port)
	const probe = (await import("node:net")).createServer().listen(0, "127.0.0.1");
	await new Promise((r) => probe.once("listening", r));
	port = (probe.address() as AddressInfo).port;
	await new Promise((r) => probe.close(r));
	server = startServer(store, { port });
	await new Promise((r) => server.once("listening", r));
	base = `http://127.0.0.1:${port}`;
});
after(() => server.close());

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
	fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

test("hook posts update the store and answer 204 with an empty body", async () => {
	const r = await post("/hook", { session_id: "abc", cwd: "/x/proj", hook_event_name: "Stop", last_assistant_message: "hello" });
	assert.equal(r.status, 204);
	assert.equal(await r.text(), "");
	const list = (await (await fetch(base + "/api/sessions")).json()) as { lastResponse?: string; state: string }[];
	assert.equal(list[0].state, "done");
	assert.equal(JSON.stringify(list).includes("hello"), false); // conversation text is never kept
});

test("statusline posts update stats", async () => {
	const r = await post("/statusline", { session_id: "abc", cost: { total_cost_usd: 0.5 } });
	assert.equal(r.status, 204);
	assert.equal(store.sessions.get("abc")?.stats.costUsd, 0.5);
});

test("viewer pages render and mark read", async () => {
	const html = await (await fetch(`${base}/s/abc`)).text();
	assert.match(html, /Claude Deck/);
	assert.equal(store.sessions.get("abc")?.unread, true);
	assert.equal((await post("/api/read/abc", {})).status, 204);
	assert.equal(store.sessions.get("abc")?.unread, false);
});

test("rejects cross-origin posts, bad json and foreign hosts", async () => {
	assert.equal((await post("/hook", {}, { Origin: "https://evil.example" })).status, 403);
	const bad = await fetch(base + "/hook", { method: "POST", body: "{nope" });
	assert.equal(bad.status, 400);
	const http = await import("node:http");
	const status = await new Promise<number>((resolve) => {
		http.get({ host: "127.0.0.1", port, path: "/api/sessions", headers: { Host: "evil.example" } }, (res) => {
			res.resume();
			resolve(res.statusCode ?? 0);
		});
	});
	assert.equal(status, 403);
});

test("setup endpoint installs hooks without Node on the user's PC", async () => {
	const fs = await import("node:fs");
	const os = await import("node:os");
	const path = await import("node:path");
	const { startServer } = await import("../src/server");
	const { SessionStore } = await import("../src/store");
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-setup-"));
	const settingsPath = path.join(dir, "settings.json");
	fs.writeFileSync(settingsPath, JSON.stringify({ model: "opus", statusLine: { type: "command", command: "echo hi" } }));
	const port = 39400 + Math.floor(Math.random() * 500);
	const server = startServer(new SessionStore(), { port, setup: { settingsPath, nodePath: "C:\\SD\\node.exe", bridgePath: "C:\\SD\\bridge\\statusline.mjs" } });
	await new Promise((r) => server.once("listening", r));
	const base = `http://127.0.0.1:${port}`;
	try {
		assert.equal((await fetch(`${base}/api/setup?action=install`, { method: "POST" })).status, 403);
		const r = await fetch(`${base}/api/setup?action=install&statusline=1`, { method: "POST", headers: { "X-Claude-Deck": "1" } });
		const j = (await r.json()) as { changed: boolean; backup: string };
		assert.equal(j.changed, true);
		assert.ok(fs.existsSync(j.backup));
		const s = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
		assert.equal(s.model, "opus");
		assert.equal(s.hooks.PermissionRequest[0].hooks[0].timeout, 660);
		assert.equal(s.statusLine.command, '"C:/SD/node.exe" "C:/SD/bridge/statusline.mjs" --chain "echo hi"');
		const st = (await (await fetch(`${base}/api/setup`)).json()) as { missingHooks: string[]; hookPort: number; statusLine: boolean };
		assert.deepEqual(st.missingHooks, []);
		assert.equal(st.hookPort, port);
		assert.equal(st.statusLine, true);
		await fetch(`${base}/api/setup?action=uninstall`, { method: "POST", headers: { "X-Claude-Deck": "1" } });
		const s2 = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
		assert.deepEqual(s2, { model: "opus", statusLine: { type: "command", command: "echo hi" } });
	} finally {
		server.close();
	}
});
