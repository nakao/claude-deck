#!/usr/bin/env node
// Claude Code status line bridge for the Claude Deck Stream Deck plugin.
//
// Claude Code pipes session JSON (cost, context window, rate limits…) into the status line command.
// This script forwards that JSON to the plugin (http://127.0.0.1:39217/statusline) and prints a status line.
//
//   node statusline.mjs                       -> prints a compact built-in status line
//   node statusline.mjs --chain "<command>"   -> runs your own status line command with the same stdin and prints its output
//
// Env: CLAUDE_DECK_PORT (default 39217)
import { spawn } from "node:child_process";
import http from "node:http";

const port = Number(process.env.CLAUDE_DECK_PORT) || 39217;
const chainIdx = process.argv.indexOf("--chain");
const chain = chainIdx >= 0 ? process.argv[chainIdx + 1] : undefined;

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
const raw = Buffer.concat(chunks).toString("utf8");

const forward = new Promise((resolve) => {
	const req = http.request(
		{ host: "127.0.0.1", port, path: "/statusline", method: "POST", headers: { "Content-Type": "application/json" }, timeout: 400 },
		(res) => {
			res.resume();
			res.on("end", resolve);
		},
	);
	req.on("error", resolve); // plugin not running: ignore
	req.on("timeout", () => {
		req.destroy();
		resolve();
	});
	req.end(raw);
});

const output = chain
	? new Promise((resolve) => {
			const child = spawn(chain, { shell: true, stdio: ["pipe", "pipe", "inherit"] });
			let out = "";
			child.stdout.on("data", (d) => (out += d));
			child.on("close", () => resolve(out.replace(/\n$/, "")));
			child.on("error", () => resolve(""));
			child.stdin.end(raw);
		})
	: Promise.resolve(defaultLine(raw));

const [, line] = await Promise.all([forward, output]);
if (line) process.stdout.write(line + "\n");

function defaultLine(text) {
	let d;
	try {
		d = JSON.parse(text);
	} catch {
		return "";
	}
	const parts = [];
	if (d.model?.display_name) parts.push(d.model.display_name);
	const ctx = d.context_window?.used_percentage;
	if (ctx != null) parts.push(`ctx ${Math.round(ctx)}%`);
	const cost = d.cost?.total_cost_usd;
	if (cost != null) parts.push(`$${cost.toFixed(2)}`);
	const five = d.rate_limits?.five_hour?.used_percentage;
	if (five != null) parts.push(`5h ${Math.round(five)}%`);
	return parts.join(" · ");
}
