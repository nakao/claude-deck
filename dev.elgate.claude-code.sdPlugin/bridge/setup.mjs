#!/usr/bin/env node
// Adds (or removes) the Claude Code hooks + status line that feed the Claude Deck Stream Deck plugin.
//
//   node setup.mjs              -> dry run: shows what would change in ~/.claude/settings.json
//   node setup.mjs --apply      -> writes the change (a backup is saved next to the file)
//   node setup.mjs --uninstall --apply
// Options: --settings <path> (default ~/.claude/settings.json)  --port <n> (default 39217)  --no-statusline
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";

const args = process.argv.slice(2);
const opt = (name) => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : undefined;
};
const apply = args.includes("--apply");
const uninstall = args.includes("--uninstall");
const withStatusLine = !args.includes("--no-statusline");
const port = Number(opt("--port")) || 39217;
const settingsPath = opt("--settings") ?? path.join(os.homedir(), ".claude", "settings.json");
const hookUrl = `http://127.0.0.1:${port}/hook`;
// Forward slashes work for node on Windows and need no escaping in bash, cmd or PowerShell.
const bridge = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "statusline.mjs").replace(/\\/g, "/");
const MARK = "statusline.mjs"; // identifies our status line command
const CHAIN_RE = / --chain "((?:[^"\\]|\\.)*)"$/;

// Events that drive the key state. Each POSTs the hook input to the plugin; the plugin always answers 204 (no decision).
const EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PermissionRequest", "Notification", "Stop", "StopFailure", "SessionEnd"];

let settings = {};
if (fs.existsSync(settingsPath)) settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
const before = JSON.stringify(settings, null, 2);

const isOurs = (h) => h?.type === "http" && typeof h.url === "string" && /^http:\/\/127\.0\.0\.1:\d+\/hook$/.test(h.url);
settings.hooks ??= {};
for (const ev of Object.keys(settings.hooks)) {
	// remove previous Claude Deck entries (idempotent re-runs)
	settings.hooks[ev] = settings.hooks[ev]
		.map((g) => ({ ...g, hooks: (g.hooks ?? []).filter((h) => !isOurs(h)) }))
		.filter((g) => g.hooks.length);
	if (!settings.hooks[ev].length) delete settings.hooks[ev];
}
if (!uninstall) {
	for (const ev of EVENTS) {
		// PermissionRequest is held open by the plugin until you answer from Stream Deck (up to 10 minutes).
		const timeout = ev === "PermissionRequest" ? 660 : 2;
		(settings.hooks[ev] ??= []).push({ hooks: [{ type: "http", url: hookUrl, timeout }] });
	}
}
if (!Object.keys(settings.hooks).length) delete settings.hooks;

// Double-quote for a POSIX shell (Claude Code runs status line commands through bash / Git Bash).
const quote = (p) => `"${p.replace(/[\\"$`]/g, "\\$&")}"`;
const current = settings.statusLine;
if (uninstall) {
	if (current?.command?.includes(MARK)) {
		const m = current.command.match(CHAIN_RE);
		if (m) settings.statusLine = { ...current, command: m[1].replace(/\\(.)/g, "$1") };
		else delete settings.statusLine;
	}
} else if (withStatusLine && !current?.command?.includes(MARK)) {
	// Keep the user's own status line: our bridge runs it with --chain and prints its output.
	const chain = current?.type === "command" && current.command ? ` --chain ${quote(current.command)}` : "";
	settings.statusLine = { ...(current ?? {}), type: "command", command: `node ${quote(bridge)}${chain}` };
}

const after = JSON.stringify(settings, null, 2);
if (before === after) {
	console.log("変更はありません (no changes).");
	process.exit(0);
}
console.log(`--- ${settingsPath} (after) ---\n${after}\n`);
if (!apply) {
	console.log("ドライランです。書き込むには --apply を付けて実行してください。 (dry run; re-run with --apply)");
	process.exit(0);
}
fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
if (fs.existsSync(settingsPath)) {
	const backup = `${settingsPath}.claude-deck-backup-${Date.now()}`;
	fs.copyFileSync(settingsPath, backup);
	console.log(`バックアップ: ${backup}`);
}
fs.writeFileSync(settingsPath, after + "\n");
console.log("書き込みました。Claude Code を再起動するか /hooks で反映を確認してください。");
