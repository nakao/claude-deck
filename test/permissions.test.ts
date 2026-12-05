import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import net from "node:net";
import { after, before, test } from "node:test";

import { PermissionBroker } from "../src/permissions";
import { startServer } from "../src/server";
import { SessionStore } from "../src/store";

const store = new SessionStore();
let holdMs = 5000;
const permissions = new PermissionBroker(store, () => holdMs);
let base = "";
let server: ReturnType<typeof startServer>;

before(async () => {
	const probe = net.createServer().listen(0, "127.0.0.1");
	await new Promise((r) => probe.once("listening", r));
	const port = (probe.address() as AddressInfo).port;
	await new Promise((r) => probe.close(r));
	server = startServer(store, { port, permissions });
	await new Promise((r) => server.once("listening", r));
	base = `http://127.0.0.1:${port}`;
});
after(() => server.close());

const hook = (body: object, signal?: AbortSignal) =>
	fetch(base + "/hook", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
const perm = (sid: string) => ({ session_id: sid, hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "git push" } });
const waitFor = async (cond: () => boolean) => {
	for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
	assert.ok(cond());
};

test("allow from Stream Deck answers the held hook with an allow decision", async () => {
	const pending = hook(perm("p1"));
	await waitFor(() => !!store.sessions.get("p1")?.awaitingDecision);
	assert.equal(store.sessions.get("p1")?.state, "permission");
	// approving over HTTP is not possible (a local process / web page must not approve tool calls)
	assert.equal((await fetch(`${base}/api/decide/p1?behavior=allow`, { method: "POST" })).status, 404);
	assert.equal(permissions.decide("p1", "allow"), true);
	const res = await pending;
	assert.equal(res.status, 200);
	assert.deepEqual(await res.json(), { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } });
	assert.equal(store.sessions.get("p1")?.state, "running");
	assert.equal(store.sessions.get("p1")?.awaitingDecision, false);
	// nothing left to answer
	assert.equal(permissions.decide("p1", "allow"), false);
});

test("deny sends a deny decision with a message", async () => {
	const pending = hook(perm("p2"));
	await waitFor(() => permissions.has("p2"));
	assert.equal(permissions.decide("p2", "deny"), true);
	const body = (await (await pending).json()) as { hookSpecificOutput: { decision: { behavior: string; message?: string } } };
	assert.equal(body.hookSpecificOutput.decision.behavior, "deny");
	assert.ok(body.hookSpecificOutput.decision.message);
});

test("a later event of the same session releases the hold with no decision", async () => {
	const pending = hook(perm("p3"));
	await waitFor(() => permissions.has("p3"));
	await hook({ session_id: "p3", hook_event_name: "PostToolUse", tool_name: "Bash" });
	const res = await pending;
	assert.equal(res.status, 204);
	assert.equal(permissions.has("p3"), false);
	assert.equal(store.sessions.get("p3")?.awaitingDecision, false);
});

test("hold timeout and client abort release the request", async () => {
	holdMs = 50;
	const res = await hook(perm("p4"));
	assert.equal(res.status, 204);
	holdMs = 5000;
	const ac = new AbortController();
	const pending = hook(perm("p5"), ac.signal).catch(() => "aborted");
	await waitFor(() => permissions.has("p5"));
	ac.abort();
	assert.equal(await pending, "aborted");
	await waitFor(() => !permissions.has("p5"));
	assert.equal(store.sessions.get("p5")?.awaitingDecision, false);
});

test("hold disabled (0) answers immediately", async () => {
	holdMs = 0;
	assert.equal((await hook(perm("p6"))).status, 204);
	holdMs = 5000;
});
