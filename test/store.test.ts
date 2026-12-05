import assert from "node:assert/strict";
import { test } from "node:test";

import { projectName, SessionStore } from "../src/store";

const base = { session_id: "s1", cwd: "/home/u/my-app" };

test("prompt → tools → stop moves through running to done with the response", () => {
	let t = 1000;
	const store = new SessionStore(() => t);
	store.applyHook({ ...base, hook_event_name: "SessionStart", source: "startup" });
	assert.equal(store.sessions.get("s1")?.state, "idle");
	assert.equal(store.sessions.get("s1")?.project, "my-app");

	t = 2000;
	store.applyHook({ ...base, hook_event_name: "UserPromptSubmit", prompt: "テストを直して" });
	store.applyHook({ ...base, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "npm test" } });
	let s = store.sessions.get("s1")!;
	assert.equal(s.state, "running");
	assert.equal(s.currentTool, "Bash");
	assert.equal(s.stateSince, 2000);

	store.applyHook({ ...base, hook_event_name: "Stop", last_assistant_message: "直しました" });
	s = store.sessions.get("s1")!;
	assert.equal(s.state, "done");
	assert.equal(JSON.stringify(s).includes("直しました"), false);
	assert.equal(s.unread, true);
	store.markRead("s1");
	assert.equal(s.unread, false);
});

test("permission request and notifications set waiting states with a message", () => {
	const store = new SessionStore();
	store.applyHook({ ...base, hook_event_name: "UserPromptSubmit", prompt: "x" });
	store.applyHook({ ...base, hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "rm -rf build" } });
	assert.equal(store.sessions.get("s1")?.state, "permission");
	assert.match(store.sessions.get("s1")!.pending!, /rm -rf build/);

	store.applyHook({ ...base, hook_event_name: "PostToolUse", tool_name: "Bash" });
	assert.equal(store.sessions.get("s1")?.state, "running");
	assert.equal(store.sessions.get("s1")?.pending, undefined);

	store.applyHook({ ...base, hook_event_name: "Notification", notification_type: "agent_needs_input", message: "どちらにしますか?" });
	assert.equal(store.sessions.get("s1")?.state, "input");
	assert.equal(store.sessions.get("s1")?.pending, "どちらにしますか?");
});

test("idle_prompt after an unread response keeps the done state", () => {
	const store = new SessionStore();
	store.applyHook({ ...base, hook_event_name: "Stop", last_assistant_message: "ok" });
	store.applyHook({ ...base, hook_event_name: "Notification", notification_type: "idle_prompt", message: "Claude is waiting for your input" });
	assert.equal(store.sessions.get("s1")?.state, "done");
});

test("unrelated notifications and subagent hooks do not change the main state", () => {
	const store = new SessionStore();
	store.applyHook({ ...base, hook_event_name: "UserPromptSubmit", prompt: "x" });
	store.applyHook({ ...base, hook_event_name: "Notification", notification_type: "auth_success", message: "ok" });
	store.applyHook({ ...base, hook_event_name: "Stop", agent_id: "sub-1", last_assistant_message: "subagent result" });
	const s = store.sessions.get("s1")!;
	assert.equal(s.state, "running");
	assert.equal(JSON.stringify(s).includes("subagent result"), false);
});

test("SessionEnd removes the session and prune drops silent ones", () => {
	let t = 0;
	const store = new SessionStore(() => t);
	store.applyHook({ ...base, hook_event_name: "SessionStart" });
	store.applyHook({ session_id: "s2", hook_event_name: "SessionStart" });
	store.applyHook({ ...base, hook_event_name: "SessionEnd", reason: "prompt_input_exit" });
	assert.equal(store.sessions.has("s1"), false);
	t = 10_000;
	store.prune(5_000);
	assert.equal(store.sessions.size, 0);
});

test("status line updates stats without touching the state", () => {
	const store = new SessionStore();
	store.applyHook({ ...base, hook_event_name: "UserPromptSubmit", prompt: "x" });
	store.applyStatusLine({
		session_id: "s1",
		session_name: "fix-tests",
		model: { id: "claude-opus-5-5", display_name: "Opus" },
		cost: { total_cost_usd: 1.25, total_lines_added: 10, total_lines_removed: 2 },
		context_window: { used_percentage: 42, total_input_tokens: 84000, total_output_tokens: 1200, context_window_size: 200000 },
		rate_limits: { five_hour: { used_percentage: 23, resets_at: 1 }, seven_day: { used_percentage: 41 } },
	});
	const s = store.sessions.get("s1")!;
	assert.equal(s.state, "running");
	assert.equal(s.name, "fix-tests");
	assert.equal(s.stats.costUsd, 1.25);
	assert.equal(s.stats.contextUsedPct, 42);
	assert.equal(s.stats.fiveHourPct, 23);
	assert.equal(s.stats.model, "Opus");
});

test("mostUrgent prefers waiting sessions, then unread responses, then running", () => {
	let t = 0;
	const store = new SessionStore(() => ++t);
	store.applyHook({ session_id: "run", hook_event_name: "UserPromptSubmit", prompt: "a" });
	store.applyHook({ session_id: "done", hook_event_name: "Stop", last_assistant_message: "b" });
	assert.equal(store.mostUrgent()?.id, "done");
	store.applyHook({ session_id: "wait", hook_event_name: "Notification", notification_type: "permission_prompt", message: "allow?" });
	assert.equal(store.mostUrgent()?.id, "wait");
	store.applyHook({ session_id: "wait", hook_event_name: "PostToolUse" });
	store.markRead("done");
	// read "done" ranks below running sessions
	assert.equal(store.mostUrgent()?.id, "wait");
	assert.deepEqual(
		store.list().map((s) => s.id),
		["run", "done", "wait"],
	);
});

test("projectName handles unix and windows paths", () => {
	assert.equal(projectName("/a/b/proj/"), "proj");
	assert.equal(projectName("C:\\Users\\me\\code\\elgate"), "elgate");
	assert.equal(projectName(undefined), "claude");
});

test("permission mode is tracked from hooks", () => {
	const store = new SessionStore();
	store.applyHook({ session_id: "m", hook_event_name: "UserPromptSubmit", prompt: "x", permission_mode: "auto" });
	assert.equal(store.sessions.get("m")?.permissionMode, "auto");
});

test("metric cycling skips metrics without data", async () => {
	const { nextMetric } = await import("../src/render");
	const store = new SessionStore();
	store.applyHook({ session_id: "d", hook_event_name: "SessionStart" });
	store.applyTranscriptStats("d", { costUsd: 1, contextUsedPct: 10, inputTokens: 100000, contextWindowSize: 1000000 });
	const s = store.sessions.get("d")!;
	assert.equal(nextMetric(s, "cost", 1), "context");
	assert.equal(nextMetric(s, "context", 1), "tokens");
	assert.equal(nextMetric(s, "tokens", 1), "cost"); // 5h / 7d / lines / duration are skipped
	assert.equal(nextMetric(s, "cost", -1), "tokens");
});

test("keys can follow sessions by project or session name", async () => {
	const ctx = await import("../src/context");
	const { store } = ctx;
	store.applyHook({ session_id: "n1", hook_event_name: "SessionStart", cwd: "C:\\Users\\me\\code\\Elgate" });
	store.applyHook({ session_id: "n2", hook_event_name: "SessionStart", cwd: "/home/me/web-app" });
	store.setTitle("n2", "Fix login bug");
	store.applyHook({ session_id: "n2", hook_event_name: "Stop", last_assistant_message: "done" });
	assert.equal(ctx.resolveSession({ match: "elgate" })?.id, "n1");
	assert.equal(ctx.resolveSession({ match: "LOGIN" })?.id, "n2");
	assert.equal(ctx.resolveSession({ match: "nothing" }), undefined);
	assert.equal(ctx.resolveSession({ slot: "2", match: "" })?.id, "n2");
	assert.equal(ctx.slotLabel({ match: "elgate" }), '"elgate"');
});

test("a resumed session keeps its original order", () => {
	let t = 1000;
	const store = new SessionStore(() => t);
	store.applyHook({ session_id: "a", hook_event_name: "SessionStart" });
	t = 2000;
	store.applyHook({ session_id: "b", hook_event_name: "SessionStart" });
	t = 3000;
	store.applyHook({ session_id: "a", hook_event_name: "SessionEnd" });
	t = 4000;
	store.applyHook({ session_id: "a", hook_event_name: "SessionStart" });
	assert.deepEqual(store.list().map((s) => s.id), ["a", "b"]);
});

test("project-thread sessions stay listed with a cloud mark", () => {
	const store = new SessionStore();
	store.applyHook({ session_id: "a", hook_event_name: "SessionStart" });
	store.applyHook({ session_id: "rc", hook_event_name: "PermissionRequest", tool_name: "Bash" });
	store.setHelper("rc", true);
	assert.deepEqual(store.list().map((s) => s.id), ["a", "rc"]);
	assert.equal(store.sessions.get("rc")?.name?.startsWith("☁ "), true);
	store.setTitle("rc", "Elgate");
	assert.equal(store.sessions.get("rc")?.name, "☁ Elgate");
});

test("desktop sessions stay listed after SessionEnd", () => {
	const store = new SessionStore();
	store.applyHook({ session_id: "d", hook_event_name: "UserPromptSubmit" });
	store.setDesktop("d");
	store.applyHook({ session_id: "d", hook_event_name: "SessionEnd" });
	assert.equal(store.list()[0]?.state, "idle");
	store.applyHook({ session_id: "t", hook_event_name: "SessionStart" });
	store.applyHook({ session_id: "t", hook_event_name: "SessionEnd" });
	assert.deepEqual(store.list().map((s) => s.id), ["d"]);
});
