import streamDeck from "@elgato/streamdeck";
import { spawn } from "node:child_process";

import { aggregateSessions, ALL_ID } from "./aggregate";
import { desktopSessionUrl, findDesktopSessionId } from "./desktop";
import { type Decision, PermissionBroker } from "./permissions";
import { DEFAULT_PORT } from "./server";
import { type Session, SessionStore } from "./store";

export const store = new SessionStore();
export const PORT = Number(process.env.CLAUDE_DECK_PORT) || DEFAULT_PORT;

/** How long a permission request is held for an answer from Stream Deck (default 10 minutes; 0 disables). */
const HOLD_MS = process.env.CLAUDE_DECK_HOLD_SECONDS !== undefined ? Number(process.env.CLAUDE_DECK_HOLD_SECONDS) * 1000 : 10 * 60 * 1000;
export const permissions = new PermissionBroker(store, () => HOLD_MS);

/** The session whose permission request a decide key answers: the pinned slot if waiting, else any waiting session. */
export function decisionTarget(t: Target | undefined): Session | undefined {
	const s = resolveSession(t);
	if (s?.awaitingDecision) return s;
	const match = t?.match?.trim();
	if (!match && t?.slot && t.slot !== "auto") return s;
	return store
		.list()
		.filter((x) => x.awaitingDecision && (!match || matches(x, match)))
		.sort((a, b) => a.stateSince - b.stateSince)[0];
}

export function decide(s: Session | undefined, behavior: Decision): boolean {
	return !!s && permissions.decide(s.id, behavior);
}

/** Which session a key follows. */
export type Target = {
	/** "auto" = the session that most needs attention, "1".."8" = Nth session by start time. */
	slot?: string;
	/** Optional text: follow sessions whose project (folder) or session name contains it (case-insensitive). Wins over slot. */
	match?: string;
};
/** Kept for older call sites. */
export type SlotSetting = string | undefined;

export function matches(s: Session, text: string): boolean {
	const q = text.trim().toLowerCase();
	if (!q) return true;
	return [s.name, s.project, s.cwd].some((v) => !!v && v.toLowerCase().includes(q));
}

export function resolveSession(t: Target | undefined): Session | undefined {
	const match = t?.match?.trim();
	const slot = t?.slot;
	if (slot === "all") {
		const pool = store.list().filter((s) => !match || matches(s, match));
		return pool.length ? aggregateSessions(pool) : undefined;
	}
	if (match) return store.mostUrgent(store.list().filter((s) => matches(s, match)));
	if (!slot || slot === "auto") return store.mostUrgent();
	const n = Number(slot);
	return Number.isInteger(n) && n > 0 ? store.list()[n - 1] : store.mostUrgent();
}

export function slotLabel(t: Target | undefined): string | undefined {
	if (t?.slot === "all") return "全体";
	if (t?.match?.trim()) return `"${t.match.trim()}"`;
	return !t?.slot || t.slot === "auto" ? undefined : `slot ${t.slot}`;
}

/** Opens the response viewer for a session (or the dashboard) in the default browser, and marks it read. */
export async function openViewer(s: Session | undefined): Promise<void> {
	if (s?.id === ALL_ID) s = undefined; // the totals have no page of their own: open the dashboard
	const url = s ? `http://127.0.0.1:${PORT}/s/${encodeURIComponent(s.id)}` : `http://127.0.0.1:${PORT}/`;
	if (s) store.markRead(s.id);
	await streamDeck.system.openUrl(url);
}

const log = streamDeck.logger.createScope("open");

function run(cmd: string, args: string[]): Promise<number | null> {
	return new Promise((resolve) => {
		const child = spawn(cmd, args, { windowsHide: true, stdio: "ignore" });
		child.on("error", (e) => {
			log.warn(`${cmd} failed: ${String(e)}`);
			resolve(null);
		});
		child.on("exit", (code) => resolve(code));
	});
}

/** Opens a custom-scheme URL (claude://…) with the OS handler. */
async function openWithOs(url: string): Promise<boolean> {
	if (process.platform === "win32") return (await run("rundll32.exe", ["url.dll,FileProtocolHandler", url])) === 0;
	if (process.platform === "darwin") return (await run("open", [url])) === 0;
	return (await run("xdg-open", [url])) === 0;
}

/** Brings the Claude desktop app window to the front. */
async function bringAppToFront(): Promise<boolean> {
	if (process.platform === "win32") {
		const script = [
			"$p = Get-Process -Name claude -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1",
			"if (-not $p) { exit 1 }",
			"Add-Type -Namespace ClaudeDeck -Name W -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool ShowWindowAsync(IntPtr h,int c); [DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport(\"user32.dll\")] public static extern bool IsIconic(IntPtr h);'",
			"if ([ClaudeDeck.W]::IsIconic($p.MainWindowHandle)) { [ClaudeDeck.W]::ShowWindowAsync($p.MainWindowHandle, 9) | Out-Null }",
			"(New-Object -ComObject WScript.Shell).AppActivate($p.Id) | Out-Null",
			"[ClaudeDeck.W]::SetForegroundWindow($p.MainWindowHandle) | Out-Null",
		].join("; ");
		const code = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")]);
		return code === 0;
	}
	if (process.platform === "darwin") return (await run("open", ["-a", "Claude"])) === 0;
	return false;
}

/**
 * Opens the session in the Claude desktop app (Code tab) when it is a desktop session,
 * and brings the app to the front. Falls back to the browser page when the app is not found.
 */
export async function focusClaudeApp(s: Session | undefined): Promise<void> {
	let opened = false;
	if (s && s.id !== ALL_ID) {
		store.markRead(s.id);
	}
	// sessions run for a project thread are not shown in the app's sidebar: only bring the app forward
	if (s && s.id !== ALL_ID && !s.helper) {
		const local = await findDesktopSessionId(s.id).catch((e) => {
			log.warn(`session lookup failed: ${String(e)}`);
			return undefined;
		});
		log.info(`session ${s.id} -> ${local ?? "not a desktop session"}`);
		if (local) {
			opened = await openWithOs(desktopSessionUrl(local));
			log.info(`open ${desktopSessionUrl(local)}: ${opened}`);
		}
	}
	const front = await bringAppToFront();
	log.info(`bring to front: ${front}`);
	if (!opened && !front) await openViewer(s);
}

/** Avoids re-sending identical images to Stream Deck (each send costs a websocket round trip). */
const lastSent = new Map<string, string>();
export function changed(key: string, value: string): boolean {
	if (lastSent.get(key) === value) return false;
	lastSent.set(key, value);
	return true;
}
export function forget(key: string): void {
	for (const k of lastSent.keys()) if (k.startsWith(key)) lastSent.delete(k);
}
