import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { desktopSessionUrl, findDesktopSessionId } from "../src/desktop";

test("maps a hook session_id to the desktop app's local_ id", async () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "cd-desk-"));
	const dir = path.join(root, "claude_x", "claude-code-sessions", "acct", "org");
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, "local_abc.json"), JSON.stringify({ sessionId: "local_abc", cliSessionId: "f5afcaf1-uuid" }));
	fs.writeFileSync(path.join(dir, "local_bad.json"), "{");
	assert.equal(await findDesktopSessionId("f5afcaf1-uuid", [root]), "local_abc");
	assert.equal(await findDesktopSessionId("unknown", [root]), undefined);
	assert.equal(desktopSessionUrl("local_abc"), "claude://code/continue?session=local_abc");
});

test("detects helper sessions run behind a project thread", async () => {
	const { findDesktopSession } = await import("../src/desktop");
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "cd-desk-"));
	const dir = path.join(root, "claude-code-sessions", "a");
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, "local_rc.json"), JSON.stringify({ sessionId: "local_rc", cliSessionId: "rc-uuid", remoteControlSpawn: { projectThreadChild: true } }));
	assert.deepEqual(await findDesktopSession("rc-uuid", [root]), { localId: "local_rc", helper: true });
});
