import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * Finds the Claude desktop app's own id ("local_…") for a Claude Code session id (the hook's session_id).
 * The desktop app keeps one JSON file per Code session (claude-code-sessions/…/local_*.json) whose
 * cliSessionId is the hook's session_id. This layout is internal to the app and may change.
 */
export type DesktopSession = { localId: string; helper: boolean };
const cache = new Map<string, DesktopSession>();

export function desktopRoots(): string[] {
	const home = os.homedir();
	if (process.platform === "win32") {
		const local = process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local");
		const roaming = process.env.APPDATA ?? path.join(home, "AppData", "Roaming");
		const roots = [path.join(local, "Claude-Data"), path.join(roaming, "Claude")];
		// Microsoft Store install: app data is virtualized under Packages\<package>\LocalCache\Roaming\Claude
		try {
			for (const d of fsSync.readdirSync(path.join(local, "Packages"))) if (/claude|anthropic/i.test(d)) roots.push(path.join(local, "Packages", d, "LocalCache"));
		} catch {
			/* no Packages folder */
		}
		return roots;
	}
	if (process.platform === "darwin") return [path.join(home, "Library", "Application Support", "Claude")];
	return [path.join(home, ".config", "Claude")];
}

async function findDirs(dir: string, name: string, depth: number, out: string[]): Promise<void> {
	let entries;
	try {
		entries = await fs.readdir(dir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const e of entries) {
		if (!e.isDirectory()) continue;
		const p = path.join(dir, e.name);
		if (e.name === name) out.push(p);
		else if (depth > 0) await findDirs(p, name, depth - 1, out);
	}
}

async function findFiles(dir: string, depth: number, out: string[]): Promise<void> {
	let entries;
	try {
		entries = await fs.readdir(dir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const e of entries) {
		const p = path.join(dir, e.name);
		if (e.isFile() && /^local_.*\.json$/.test(e.name)) out.push(p);
		else if (e.isDirectory() && depth > 0) await findFiles(p, depth - 1, out);
	}
}

/** Returns the desktop app's session id ("local_…") for a hook session_id, or undefined (e.g. terminal sessions). */
export async function findDesktopSessionId(cliSessionId: string, roots = desktopRoots()): Promise<string | undefined> {
	return (await findDesktopSession(cliSessionId, roots))?.localId;
}

/** Desktop app info for a hook session_id: its "local_…" id and whether it is a helper run behind a project thread. */
export async function findDesktopSession(cliSessionId: string, roots = desktopRoots()): Promise<DesktopSession | undefined> {
	const hit = cache.get(cliSessionId);
	if (hit) return hit;
	const dirs: string[] = [];
	for (const r of roots) await findDirs(r, "claude-code-sessions", 4, dirs);
	const files: string[] = [];
	for (const d of dirs) await findFiles(d, 4, files);
	for (const f of files) {
		try {
			const j = JSON.parse(await fs.readFile(f, "utf8")) as {
				cliSessionId?: string;
				sessionId?: string;
				rcChild?: boolean;
				remoteControlSpawn?: { projectThreadChild?: boolean };
			};
			const localId = j.sessionId ?? path.basename(f, ".json");
			const helper = j.rcChild === true || j.remoteControlSpawn?.projectThreadChild === true;
			if (j.cliSessionId) cache.set(j.cliSessionId, { localId, helper });
		} catch {
			/* skip unreadable files */
		}
	}
	return cache.get(cliSessionId);
}

export function desktopSessionUrl(localId: string): string {
	return `claude://code/continue?session=${encodeURIComponent(localId)}`;
}
