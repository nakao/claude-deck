import streamDeck from "@elgato/streamdeck";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { SessionDialAction } from "./actions/session-dial";
import { SessionStatAction } from "./actions/session-stat";
import { SessionStatusAction } from "./actions/session-status";
import { PORT, store } from "./context";
import { startServer } from "./server";

const logger = streamDeck.logger.createScope("claude-deck");
streamDeck.logger.setLevel("info");

// Persist sessions across plugin restarts (Stream Deck restarts the plugin on updates / wake).
const stateFile = path.join(os.tmpdir(), "claude-deck", "sessions.json");
try {
	store.load(JSON.parse(fs.readFileSync(stateFile, "utf8")));
} catch {
	/* first run */
}
let saveTimer: NodeJS.Timeout | undefined;
store.on("change", () => {
	clearTimeout(saveTimer);
	saveTimer = setTimeout(() => {
		fs.mkdirSync(path.dirname(stateFile), { recursive: true });
		fs.writeFile(stateFile, JSON.stringify(store), () => undefined);
	}, 1000);
});

// Sessions whose terminal was closed without SessionEnd disappear after 12 hours of silence.
setInterval(() => store.prune(12 * 60 * 60 * 1000), 10 * 60 * 1000);
store.prune(12 * 60 * 60 * 1000);

startServer(store, { port: PORT, log: (m) => logger.info(m) });

streamDeck.actions.registerAction(new SessionStatusAction());
streamDeck.actions.registerAction(new SessionStatAction());
streamDeck.actions.registerAction(new SessionDialAction());

streamDeck.connect();
