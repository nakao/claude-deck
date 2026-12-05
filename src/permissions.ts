import type { ServerResponse } from "node:http";

import type { HookInput, SessionStore } from "./store";

export type Decision = "allow" | "deny";

type Pending = { id: number; sessionId: string; res: ServerResponse; timer: NodeJS.Timeout; tool?: string };

/**
 * Holds PermissionRequest hook calls open so the user can answer from Stream Deck (or the viewer).
 *
 * Claude Code shows its own permission dialog at the same time (in the desktop app the hook runs alongside
 * the dialog, and whichever answers first wins). The held request is released with "no decision" when:
 * - the hold time runs out,
 * - Claude Code closes the request (it timed out or the user answered in Claude Code), or
 * - any later hook event of the same session arrives (the user answered in Claude Code, and Claude moved on).
 */
export class PermissionBroker {
	private pending: Pending[] = [];
	private seq = 0;

	constructor(
		private readonly store: SessionStore,
		private readonly holdMs: () => number,
	) {}

	/** Returns true when the response was taken over (caller must not answer it). */
	hold(input: HookInput, res: ServerResponse): boolean {
		const sessionId = input.session_id;
		const hold = this.holdMs();
		if (!sessionId || hold <= 0 || input.agent_id) return false;
		const p: Pending = {
			id: ++this.seq,
			sessionId,
			res,
			tool: input.tool_name,
			timer: setTimeout(() => this.release(p), hold),
		};
		res.on("close", () => this.forget(p));
		this.pending.push(p);
		this.sync(sessionId);
		return true;
	}

	/** Called for every other hook event: a later event means the request was already answered in Claude Code. */
	onOtherEvent(input: HookInput): void {
		if (!input.session_id || input.hook_event_name === "Notification") return;
		for (const p of this.pending.filter((x) => x.sessionId === input.session_id)) this.release(p);
	}

	has(sessionId: string): boolean {
		return this.pending.some((p) => p.sessionId === sessionId);
	}

	/** Answers the oldest held request of the session. Returns false when nothing is waiting. */
	decide(sessionId: string, behavior: Decision): boolean {
		const p = this.pending.find((x) => x.sessionId === sessionId);
		if (!p) return false;
		const decision =
			behavior === "allow" ? { behavior: "allow" } : { behavior: "deny", message: "Stream Deck から拒否されました (denied from Stream Deck)." };
		this.finish(p, JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } }));
		const s = this.store.sessions.get(sessionId);
		if (s) this.store.resolvePermission(sessionId, behavior === "allow" ? "running" : "done");
		return true;
	}

	private release(p: Pending): void {
		this.finish(p, undefined);
	}

	private finish(p: Pending, body: string | undefined): void {
		if (!this.forget(p)) return;
		if (!p.res.writableEnded && !p.res.destroyed) {
			if (body) p.res.writeHead(200, { "Content-Type": "application/json" }).end(body);
			else p.res.writeHead(204).end();
		}
	}

	private forget(p: Pending): boolean {
		const i = this.pending.indexOf(p);
		if (i < 0) return false;
		clearTimeout(p.timer);
		this.pending.splice(i, 1);
		this.sync(p.sessionId);
		return true;
	}

	private sync(sessionId: string): void {
		this.store.setAwaitingDecision(sessionId, this.has(sessionId));
	}
}
