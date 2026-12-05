import assert from "node:assert/strict";
import { test } from "node:test";

import { aggregateSessions, ALL_ID } from "../src/aggregate";
import { statValue } from "../src/render";
import type { Session } from "../src/store";

const mk = (id: string, state: Session["state"], stats: Session["stats"]): Session => ({
	id, project: id, state, unread: false, startedAt: 1, updatedAt: 2, stateSince: 1, stats,
});

test("aggregate sums cost and tokens, takes max context", () => {
	const all = aggregateSessions([
		mk("a", "done", { costUsd: 2.35, contextUsedPct: 13.2, inputTokens: 1000, outputTokens: 10 }),
		mk("b", "permission", { costUsd: 0.37, contextUsedPct: 7.7, inputTokens: 500, outputTokens: 5 }),
		mk("c", "idle", {}),
	]);
	assert.equal(all.id, ALL_ID);
	assert.equal(all.name, "全体 3件");
	assert.equal(all.state, "permission");
	assert.ok(Math.abs(all.stats.costUsd! - 2.72) < 1e-9);
	assert.equal(all.stats.contextUsedPct, 13.2);
	assert.equal(statValue(all, "tokens").value, "2k");
	assert.equal(statValue(all, "context").label, "Context max");
	assert.equal(statValue(all, "fiveHour").value, "–");
});
