import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { SessionStore } from "../src/store";
import { modelDisplayName, priceFor, TranscriptReader, toStats } from "../src/transcript";

const line = (o: unknown) => JSON.stringify(o) + "\n";
const assistant = (id: string, usage: object, extra: object = {}) =>
	line({ type: "assistant", isSidechain: false, message: { id, model: "claude-opus-5-5", role: "assistant", usage }, ...extra });

test("sums usage once per message id, reads incrementally, and estimates cost/context", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-"));
	const file = path.join(dir, "t.jsonl");
	fs.writeFileSync(
		file,
		line({ type: "user", message: { role: "user", content: "hi" } }) +
			// streamed message: same id appears twice, must count once
			assistant("m1", { input_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 0, output_tokens: 5 }) +
			assistant("m1", { input_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 0, output_tokens: 50 }),
	);
	const r = new TranscriptReader();
	let t = r.read(file)!;
	assert.equal(t.inputTokens, 1010);
	assert.equal(t.outputTokens, 50);
	// 10*4 + 1000*5 + 50*20 per 1M
	assert.ok(Math.abs(t.costUsd - (10 * 4 + 1000 * 5 + 50 * 20) / 1e6) < 1e-12);

	fs.appendFileSync(file, assistant("m2", { input_tokens: 5, cache_read_input_tokens: 1010, cache_creation_input_tokens: 60, output_tokens: 100 }));
	fs.appendFileSync(file, line({ type: "assistant", isSidechain: true, message: { id: "s1", model: "claude-haiku-5-5", usage: { input_tokens: 999999, output_tokens: 1 } } }));
	fs.appendFileSync(file, '{"type":"assistant","partial'); // incomplete last line is ignored until finished
	t = r.read(file)!;
	assert.equal(t.contextTokens, 5 + 1010 + 60 + 100); // last main-chain message, not the sidechain
	assert.equal(t.contextWindowSize, 1_000_000);
	assert.equal(t.model, "claude-opus-5-5");
	assert.equal(toStats(t).model, "Opus 5.5");
	assert.equal(toStats(t).inputTokens, t.contextTokens);
	assert.equal(toStats(t).outputTokens, 100);
	assert.equal(t.title, undefined);
	fs.appendFileSync(file, 'tial":1}\n' + line({ type: "custom-title", customTitle: "テキストファイル作成", sessionId: "x" }));
	assert.equal(r.read(file)!.title, "テキストファイル作成");
});

test("transcript stats do not override a recent status line", () => {
	let now = 0;
	const store = new SessionStore(() => now);
	store.applyHook({ session_id: "a", hook_event_name: "SessionStart" });
	store.applyTranscriptStats("a", { costUsd: 1 });
	assert.equal(store.sessions.get("a")?.stats.costUsd, 1);
	assert.equal(store.sessions.get("a")?.statsSource, "transcript");
	store.applyStatusLine({ session_id: "a", cost: { total_cost_usd: 2 } });
	store.applyTranscriptStats("a", { costUsd: 3 });
	assert.equal(store.sessions.get("a")?.stats.costUsd, 2);
	now = 10 * 60 * 1000;
	store.applyTranscriptStats("a", { costUsd: 3 });
	assert.equal(store.sessions.get("a")?.stats.costUsd, 3);
});

test("model helpers", () => {
	assert.equal(priceFor("claude-sonnet-5-5")?.input, 2);
	assert.equal(priceFor("claude-haiku-4-5-20251001")?.context, 200_000);
	assert.equal(modelDisplayName("claude-opus-4-8"), "Opus 4.8");
	assert.equal(modelDisplayName("claude-haiku-4-5-20251001"), "Haiku 4.5");
});
