import type { Session, SessionStats } from "./store";

/** Id of the virtual session that sums up all sessions ("全体"). */
export const ALL_ID = "__all__";

const PRIORITY: Record<Session["state"], number> = { permission: 6, input: 5, error: 4, running: 3, done: 2, idle: 1 };

function sum(list: SessionStats[], k: keyof SessionStats): number | undefined {
	const vals = list.map((s) => s[k]).filter((v): v is number => typeof v === "number");
	return vals.length ? vals.reduce((a, b) => a + b, 0) : undefined;
}
function max(list: SessionStats[], k: keyof SessionStats): number | undefined {
	const vals = list.map((s) => s[k]).filter((v): v is number => typeof v === "number");
	return vals.length ? Math.max(...vals) : undefined;
}

/**
 * A virtual session holding the totals of the given sessions:
 * cost, tokens and changed lines are summed; context % is the highest one;
 * the 5h / 7d rate limits are account-wide, so the highest (= latest) value is used.
 */
export function aggregateSessions(list: Session[], now = Date.now()): Session {
	const st = list.map((s) => s.stats);
	const top = [...list].sort((a, b) => PRIORITY[b.state] - PRIORITY[a.state])[0];
	const tokens = (sum(st, "inputTokens") ?? 0) + (sum(st, "outputTokens") ?? 0);
	return {
		id: ALL_ID,
		name: `全体 ${list.length}件`,
		project: "全体",
		state: top?.state ?? "idle",
		unread: list.some((s) => s.unread),
		startedAt: Math.min(now, ...list.map((s) => s.startedAt)),
		updatedAt: Math.max(0, ...list.map((s) => s.updatedAt)),
		stateSince: top?.stateSince ?? now,
		stats: {
			costUsd: sum(st, "costUsd"),
			contextUsedPct: max(st, "contextUsedPct"),
			inputTokens: list.some((s) => s.stats.inputTokens !== undefined) ? tokens : undefined,
			linesAdded: sum(st, "linesAdded"),
			linesRemoved: sum(st, "linesRemoved"),
			durationMs: sum(st, "durationMs"),
			fiveHourPct: max(st, "fiveHourPct"),
			sevenDayPct: max(st, "sevenDayPct"),
		},
	};
}
