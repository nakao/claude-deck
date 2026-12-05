import streamDeck from "@elgato/streamdeck";

import { type Decision, PermissionBroker } from "./permissions";
import { DEFAULT_PORT } from "./server";
import { type Session, SessionStore } from "./store";

export const store = new SessionStore();
export const PORT = Number(process.env.CLAUDE_DECK_PORT) || DEFAULT_PORT;

/** How long a permission request is held for an answer from Stream Deck (default 10 minutes; 0 disables). */
const HOLD_MS = process.env.CLAUDE_DECK_HOLD_SECONDS !== undefined ? Number(process.env.CLAUDE_DECK_HOLD_SECONDS) * 1000 : 10 * 60 * 1000;
export const permissions = new PermissionBroker(store, () => HOLD_MS);

/** The session whose permission request a decide key answers: the pinned slot if waiting, else any waiting session. */
export function decisionTarget(slot: SlotSetting): Session | undefined {
	const s = resolveSession(slot);
	if (s?.awaitingDecision) return s;
	if (slot && slot !== "auto") return s;
	return store.list().filter((x) => x.awaitingDecision).sort((a, b) => a.stateSince - b.stateSince)[0];
}

export function decide(s: Session | undefined, behavior: Decision): boolean {
	return !!s && permissions.decide(s.id, behavior);
}

/** "auto" = the session that most needs attention, "1".."8" = Nth session by start time. */
export type SlotSetting = string | undefined;

export function resolveSession(slot: SlotSetting): Session | undefined {
	if (!slot || slot === "auto") return store.mostUrgent();
	const n = Number(slot);
	return Number.isInteger(n) && n > 0 ? store.list()[n - 1] : store.mostUrgent();
}

export function slotLabel(slot: SlotSetting): string | undefined {
	return !slot || slot === "auto" ? undefined : `slot ${slot}`;
}

/** Opens the response viewer for a session (or the dashboard) in the default browser, and marks it read. */
export async function openViewer(s: Session | undefined): Promise<void> {
	const url = s ? `http://127.0.0.1:${PORT}/s/${encodeURIComponent(s.id)}` : `http://127.0.0.1:${PORT}/`;
	if (s) store.markRead(s.id);
	await streamDeck.system.openUrl(url);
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
