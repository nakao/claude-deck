import streamDeck from "@elgato/streamdeck";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { SessionDialAction } from "./actions/session-dial";
import { SessionStatAction } from "./actions/session-stat";
import { SessionDecideAction } from "./actions/session-decide";
import { SessionStatusAction } from "./actions/session-status";
import { permissions, PORT, store } from "./context";
import { findDesktopSession } from "./desktop";
import { startServer } from "./server";
import { TranscriptReader, toStats } from "./transcript";

const logger = streamDeck.logger.createScope("claude-deck");
streamDeck.logger.setLevel("info");

// Persist sessions across plugin restarts (Stream Deck restarts the plugin on updates / wake).
const stateFile = path.join(os.tmpdir(), "claude-deck", "sessions.json");
try {
	store.load(JSON.parse(fs.readFileSync(stateFile, "utf8")));
	for (const s of store.sessions.values()) s.awaitingDecision = false; // held requests do not survive a restart
} catch {
	/* first run */
}
let saveTimer: NodeJS.Timeout | undefined;
store.on("change", () => {
	clearTimeout(saveTimer);
	saveTimer = setTimeout(() => {
		fs.mkdirSync(path.dirname(stateFile), { recursive: true, mode: 0o700 });
		fs.writeFile(stateFile, JSON.stringify(store), { mode: 0o600 }, () => undefined);
	}, 1000);
});

// Sessions whose terminal was closed without SessionEnd disappear after 12 hours of silence.
setInterval(() => store.prune(12 * 60 * 60 * 1000), 10 * 60 * 1000);
store.prune(12 * 60 * 60 * 1000);

// Stats from the transcript (works without a status line, e.g. in the Claude desktop app).
const transcripts = new TranscriptReader();
const pending = new Map<string, NodeJS.Timeout>();
// Hide helper sessions that the desktop app runs behind project threads (they have no place in its sidebar).
const checked = new Set<string>();
store.on("hook", (s: { id: string }) => {
	if (checked.has(s.id)) return;
	checked.add(s.id);
	void findDesktopSession(s.id)
		.then((d) => {
			if (d) store.setDesktop(s.id);
			if (d?.helper) store.setHelper(s.id, true);
			else if (!d) setTimeout(() => checked.delete(s.id), 60_000); // the app may write its file a little later
		})
		.catch(() => undefined);
});

store.on("hook", (s: { id: string; transcriptPath?: string }) => {
	if (!s.transcriptPath) return;
	clearTimeout(pending.get(s.id));
	pending.set(
		s.id,
		setTimeout(() => {
			pending.delete(s.id);
			const session = store.sessions.get(s.id);
			if (!session?.transcriptPath) return;
			try {
				const t = transcripts.read(session.transcriptPath);
				if (t) {
					store.setTitle(s.id, t.title);
					store.applyTranscriptStats(s.id, toStats(t));
				}
			} catch (e) {
				logger.warn(`transcript read failed: ${String(e)}`);
			}
		}, 750),
	);
});

// The plugin runs from its .sdPlugin folder; the status line bridge lives in bridge/ and runs on Stream Deck's own Node.js.
const bridgePath = path.resolve(path.dirname(process.argv[1] ?? path.join("bin", "plugin.js")), "..", "bridge", "statusline.mjs");
startServer(store, { port: PORT, log: (m) => logger.info(m), permissions, setup: { nodePath: process.execPath, bridgePath } });

streamDeck.actions.registerAction(new SessionStatusAction());
streamDeck.actions.registerAction(new SessionStatAction());
streamDeck.actions.registerAction(new SessionDialAction());
streamDeck.actions.registerAction(new SessionDecideAction());

streamDeck.connect();
