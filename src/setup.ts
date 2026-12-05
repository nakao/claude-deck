import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Adds / removes the Claude Code hooks (+ optional status line bridge) that feed Claude Deck,
 * from inside the plugin, so users need no Node.js of their own. Same result as bridge/setup.mjs.
 */
export const HOOK_EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PermissionRequest", "Notification", "Stop", "StopFailure", "SessionEnd"];
const MARK = "statusline.mjs";
const CHAIN_RE = / --chain "((?:[^"\\]|\\.)*)"$/;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type PlanOptions = { port: number; uninstall?: boolean; statusLine?: boolean; nodePath?: string; bridgePath?: string };
export type SetupStatus = { settingsPath: string; exists: boolean; hooks: string[]; missingHooks: string[]; hookPort?: number; statusLine: boolean; statusLineCommand?: string; error?: string };

const isOurs = (h: Json) => h?.type === "http" && typeof h.url === "string" && /^http:\/\/127\.0\.0\.1:\d+\/hook$/.test(h.url);
/** Double-quote for a POSIX shell (Claude Code runs status line commands through bash / Git Bash). */
const quote = (p: string) => `"${p.replace(/[\\"$`]/g, "\\$&")}"`;
const slash = (p: string) => p.replace(/\\/g, "/");

export function defaultSettingsPath(): string {
	return path.join(os.homedir(), ".claude", "settings.json");
}

/** Returns a new settings object with Claude Deck's entries added (or removed). Other entries are kept. */
export function planSettings(input: Json, o: PlanOptions): Json {
	const settings: Json = JSON.parse(JSON.stringify(input ?? {}));
	settings.hooks ??= {};
	for (const ev of Object.keys(settings.hooks)) {
		if (!Array.isArray(settings.hooks[ev])) continue;
		settings.hooks[ev] = settings.hooks[ev].map((g: Json) => ({ ...g, hooks: (g.hooks ?? []).filter((h: Json) => !isOurs(h)) })).filter((g: Json) => g.hooks.length);
		if (!settings.hooks[ev].length) delete settings.hooks[ev];
	}
	if (!o.uninstall) {
		for (const ev of HOOK_EVENTS) {
			// PermissionRequest is held open by the plugin until it is answered from Stream Deck (up to 10 minutes).
			(settings.hooks[ev] ??= []).push({ hooks: [{ type: "http", url: `http://127.0.0.1:${o.port}/hook`, timeout: ev === "PermissionRequest" ? 660 : 2 }] });
		}
	}
	if (!Object.keys(settings.hooks).length) delete settings.hooks;

	const current: Json | undefined = settings.statusLine;
	const ours = typeof current?.command === "string" && current.command.includes(MARK);
	let userCommand: string | undefined = !ours && current?.type === "command" ? current.command : undefined;
	if (ours) {
		const m = String(current!.command).match(CHAIN_RE);
		userCommand = m ? m[1].replace(/\\(.)/g, "$1") : undefined;
	}
	if (o.uninstall || o.statusLine === false) {
		if (ours) {
			if (userCommand) settings.statusLine = { ...current, command: userCommand };
			else delete settings.statusLine;
		}
	} else if (o.statusLine && o.bridgePath) {
		const node = o.nodePath ? quote(slash(o.nodePath)) : "node";
		const chain = userCommand ? ` --chain ${quote(userCommand)}` : "";
		settings.statusLine = { ...(current ?? {}), type: "command", command: `${node} ${quote(slash(o.bridgePath))}${chain}` };
	}
	return settings;
}

export function readStatus(settingsPath = defaultSettingsPath()): SetupStatus {
	const st: SetupStatus = { settingsPath, exists: fs.existsSync(settingsPath), hooks: [], missingHooks: [...HOOK_EVENTS], statusLine: false };
	if (!st.exists) return st;
	try {
		const s: Json = JSON.parse(fs.readFileSync(settingsPath, "utf8") || "{}");
		for (const [ev, groups] of Object.entries<Json[]>(s.hooks ?? {})) {
			const h = (Array.isArray(groups) ? groups : []).flatMap((g) => g.hooks ?? []).find(isOurs);
			if (h) {
				st.hooks.push(ev);
				st.hookPort = Number(new URL(h.url).port);
			}
		}
		st.missingHooks = HOOK_EVENTS.filter((e) => !st.hooks.includes(e));
		st.statusLineCommand = s.statusLine?.command;
		st.statusLine = typeof st.statusLineCommand === "string" && st.statusLineCommand.includes(MARK);
	} catch (e) {
		st.error = `settings.json を読めません: ${String(e)}`;
	}
	return st;
}

/** Writes the change (a backup of the old file is kept next to it). Returns the backup path, if any. */
export function applySetup(o: PlanOptions, settingsPath = defaultSettingsPath()): { changed: boolean; backup?: string } {
	const exists = fs.existsSync(settingsPath);
	const raw = exists ? fs.readFileSync(settingsPath, "utf8") : "";
	const before: Json = raw.trim() ? JSON.parse(raw) : {}; // throws on broken JSON: never overwrite a file we cannot read
	const after = planSettings(before, o);
	if (JSON.stringify(before) === JSON.stringify(after)) return { changed: false };
	fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
	let backup: string | undefined;
	if (exists) {
		backup = `${settingsPath}.claude-deck-backup-${Date.now()}`;
		fs.copyFileSync(settingsPath, backup);
	}
	fs.writeFileSync(settingsPath, JSON.stringify(after, null, 2) + "\n");
	return { changed: true, backup };
}
