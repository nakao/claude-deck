import http from "node:http";

import type { Decision, PermissionBroker } from "./permissions";
import type { HookInput, SessionStore, StatusLineInput } from "./store";
import { viewerHtml } from "./viewer";

export const DEFAULT_PORT = 39217;
const MAX_BODY = 2 * 1024 * 1024;

export type ServerOptions = { port: number; host?: string; log?: (msg: string) => void; permissions?: PermissionBroker };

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
 * - POST /api/decide/:id?behavior=allow|deny: answer a held permission request
 * - POST /api/remove/:id: remove a session from the list
 *
 * Only listens on 127.0.0.1, rejects foreign Host headers (DNS rebinding) and cross-origin POSTs.
 */
export function startServer(store: SessionStore, opts: ServerOptions): http.Server {
	const host = opts.host ?? "127.0.0.1";
	const allowedHosts = new Set([`127.0.0.1:${opts.port}`, `localhost:${opts.port}`]);

	const server = http.createServer((req, res) => {
		const send = (code: number, body: string, type = "application/json; charset=utf-8") => {
			res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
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
					const input = body as HookInput;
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
				if (url.pathname.startsWith("/api/decide/")) {
					const behavior = url.searchParams.get("behavior") as Decision;
					if (behavior !== "allow" && behavior !== "deny") return send(400, '{"error":"behavior must be allow or deny"}');
					const ok = opts.permissions?.decide(decodeURIComponent(url.pathname.slice("/api/decide/".length)), behavior) ?? false;
					return send(ok ? 200 : 409, JSON.stringify({ ok }));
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
