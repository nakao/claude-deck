import crypto from "node:crypto";
import http from "node:http";

import type { PermissionBroker } from "./permissions";
import type { HookInput, SessionStore, StatusLineInput } from "./store";
import { applySetup, readStatus } from "./setup";
import { setupHtml } from "./setup-page";
import { viewerHtml } from "./viewer";

export const DEFAULT_PORT = 39217;
const MAX_BODY = 2 * 1024 * 1024;

export type ServerOptions = {
	port: number;
	host?: string;
	log?: (msg: string) => void;
	permissions?: PermissionBroker;
	/** Enables the /setup page. Paths used for the status line command; settingsPath defaults to ~/.claude/settings.json. */
	setup?: { settingsPath?: string; nodePath?: string; bridgePath?: string };
};

/**
 * Local HTTP server that receives Claude Code hook / status line events and serves the response viewer.
 *
 * Endpoints:
 * - POST /hook        : body = Claude Code hook input (configure as `"type": "http"` hooks)
 * - POST /statusline  : body = status line JSON (sent by bridge/statusline.mjs)
 * - GET  /            : dashboard of all sessions
 * - GET  /s/:id       : one session (last prompt, last response, pending request, stats)
 * - GET  /api/sessions: JSON
 * - POST /api/read/:id: mark a session as read
 * - POST /api/remove/:id: remove a session from the list
 * - GET  /setup, GET /api/setup, POST /api/setup?action=install|uninstall&statusline=0|1 : add Claude Deck to Claude Code's settings
 *
 * Only listens on 127.0.0.1, rejects foreign Host headers (DNS rebinding) and cross-origin POSTs.
 */
export function startServer(store: SessionStore, opts: ServerOptions): http.Server {
	const host = opts.host ?? "127.0.0.1";
	const allowedHosts = new Set([`127.0.0.1:${opts.port}`, `localhost:${opts.port}`]);

	const server = http.createServer((req, res) => {
		const send = (code: number, body: string, type = "application/json; charset=utf-8") => {
			const headers: Record<string, string> = { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
			if (type.startsWith("text/html")) {
				// Only our own inline script may run, and it may only talk to this server.
				const nonce = crypto.randomBytes(16).toString("base64");
				body = body.replace(/<script>/g, `<script nonce="${nonce}">`);
				headers["Content-Security-Policy"] =
					`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
				headers["Referrer-Policy"] = "no-referrer";
			}
			res.writeHead(code, headers);
			res.end(body);
		};

		if (!allowedHosts.has(req.headers.host ?? "")) return send(403, '{"error":"forbidden host"}');
		const url = new URL(req.url ?? "/", `http://${req.headers.host}`);

		if (req.method === "GET") {
			if (url.pathname === "/api/sessions") return send(200, JSON.stringify(store.list()));
			if (url.pathname === "/" || url.pathname.startsWith("/s/")) {
				const id = url.pathname.startsWith("/s/") ? decodeURIComponent(url.pathname.slice(3)) : undefined;
				return send(200, viewerHtml(id), "text/html; charset=utf-8");
			}
			if (opts.setup && url.pathname === "/setup") return send(200, setupHtml(), "text/html; charset=utf-8");
			if (opts.setup && url.pathname === "/api/setup") return send(200, JSON.stringify({ ...readStatus(opts.setup.settingsPath), port: opts.port }));
			if (url.pathname === "/health") return send(200, '{"ok":true}');
			return send(404, '{"error":"not found"}');
		}

		if (req.method !== "POST") return send(405, '{"error":"method not allowed"}');
		const origin = req.headers.origin;
		if (origin && !allowedHosts.has(origin.replace(/^https?:\/\//, ""))) return send(403, '{"error":"forbidden origin"}');

		let size = 0;
		const chunks: Buffer[] = [];
		req.on("data", (c: Buffer) => {
			size += c.length;
			if (size > MAX_BODY) {
				send(413, '{"error":"too large"}');
				req.destroy();
			} else chunks.push(c);
		});
		req.on("end", () => {
			if (res.writableEnded) return;
			let body: unknown = {};
			try {
				const raw = Buffer.concat(chunks).toString("utf8");
				body = raw ? JSON.parse(raw) : {};
			} catch {
				return send(400, '{"error":"invalid json"}');
			}
			try {
				if (url.pathname === "/hook") {
					const input = body as HookInput & Record<string, unknown>;
					// Claude Code sends the whole hook input; drop the conversation text right away (never kept or shown).
					for (const k of ["prompt", "last_assistant_message", "tool_response", "transcript"]) delete input[k];
					if (input.hook_event_name !== "PermissionRequest") opts.permissions?.onOtherEvent(input);
					store.applyHook(input);
					// PermissionRequest: keep the request open so it can be answered from Stream Deck.
					if (input.hook_event_name === "PermissionRequest" && opts.permissions?.hold(input, res)) return;
					// Empty 2xx = "no decision": Claude Code continues as if the hook was not there.
					res.writeHead(204).end();
					return;
				}
				if (url.pathname === "/statusline") {
					store.applyStatusLine(body as StatusLineInput);
					res.writeHead(204).end();
					return;
				}
				if (opts.setup && url.pathname === "/api/setup") {
					// custom header: a plain cross-site form cannot send it (and would need a CORS preflight we never answer)
					if (req.headers["x-claude-deck"] !== "1") return send(403, '{"error":"missing header"}');
					const action = url.searchParams.get("action");
					if (action !== "install" && action !== "uninstall") return send(400, '{"error":"action must be install or uninstall"}');
					try {
						const r = applySetup(
							{ port: opts.port, uninstall: action === "uninstall", statusLine: url.searchParams.get("statusline") === "1", nodePath: opts.setup.nodePath, bridgePath: opts.setup.bridgePath },
							opts.setup.settingsPath,
						);
						opts.log?.(`setup ${action}: changed=${r.changed}`);
						return send(200, JSON.stringify(r));
					} catch (e) {
						return send(500, JSON.stringify({ error: String(e) }));
					}
				}
				if (url.pathname.startsWith("/api/remove/")) {
					store.remove(decodeURIComponent(url.pathname.slice("/api/remove/".length)));
					res.writeHead(204).end();
					return;
				}
				if (url.pathname.startsWith("/api/read/")) {
					store.markRead(decodeURIComponent(url.pathname.slice("/api/read/".length)));
					res.writeHead(204).end();
					return;
				}
				send(404, '{"error":"not found"}');
			} catch (e) {
				opts.log?.(`request failed: ${String(e)}`);
				send(500, '{"error":"internal"}');
			}
		});
	});

	server.on("error", (e) => opts.log?.(`server error: ${String(e)}`));
	server.listen(opts.port, host, () => opts.log?.(`listening on http://${host}:${opts.port}`));
	return server;
}
