import type { AgentState, Session } from "./store";
import { ALL_ID } from "./aggregate";

export const STATE_STYLE: Record<AgentState, { bg: string; fg: string; label: string; short: string }> = {
	idle: { bg: "#2b2b2b", fg: "#bdbdbd", label: "待機中", short: "IDLE" },
	running: { bg: "#1f4f99", fg: "#ffffff", label: "実行中", short: "RUN" },
	permission: { bg: "#c25e00", fg: "#ffffff", label: "許可待ち", short: "ALLOW?" },
	input: { bg: "#b8860b", fg: "#ffffff", label: "入力待ち", short: "INPUT" },
	done: { bg: "#1e7a3c", fg: "#ffffff", label: "応答あり", short: "DONE" },
	error: { bg: "#a11d2b", fg: "#ffffff", label: "エラー", short: "ERROR" },
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf8,${encodeURIComponent(svg)}`;

/** Truncates to fit roughly `max` display columns (CJK counts as 2). */
export function fit(text: string, max: number): string {
	let w = 0;
	let out = "";
	for (const ch of text) {
		const cw = /[ᄀ-￿]/.test(ch) ? 2 : 1;
		if (w + cw > max) return out + "…";
		w += cw;
		out += ch;
	}
	return out;
}

export function formatElapsed(ms: number): string {
	const s = Math.max(0, Math.floor(ms / 1000));
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}m${String(s % 60).padStart(2, "0")}`;
	const h = Math.floor(m / 60);
	return `${h}h${String(m % 60).padStart(2, "0")}`;
}

export const formatCost = (usd?: number) => (usd === undefined ? "–" : usd >= 100 ? `$${usd.toFixed(0)}` : `$${usd.toFixed(2)}`);
export const formatPct = (p?: number) => (p === undefined ? "–" : `${Math.round(p)}%`);
export function formatTokens(n?: number): string {
	if (n === undefined) return "–";
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
	if (n >= 1_000) return `${(n / 1_000).toFixed(0)}k`;
	return String(n);
}

/**
 * Key image (144×144) for the session status action.
 * `blink` toggles the highlight so waiting states pulse on the device.
 */
export function statusKeySvg(s: Session | undefined, now: number, blink: boolean, slotLabel?: string): string {
	if (!s) {
		return keyFrame("#1a1a1a", [
			text(72, 62, "Claude", 22, "#8a8a8a", 700),
			text(72, 92, "セッションなし", 16, "#6a6a6a"),
			slotLabel ? text(72, 126, slotLabel, 14, "#555") : "",
		]);
	}
	const st = STATE_STYLE[s.state];
	const waiting = s.state === "permission" || s.state === "input";
	const bg = waiting && blink ? lighten(st.bg) : st.bg;
	const unreadDot = s.unread ? `<circle cx="126" cy="18" r="9" fill="#ffffff"/><circle cx="126" cy="18" r="5" fill="${st.bg}"/>` : "";
	const sub =
		s.state === "running" && s.currentTool
			? fit(s.currentTool, 12)
			: s.state === "running" || waiting
				? formatElapsed(now - s.stateSince)
				: s.stats.contextUsedPct !== undefined
					? `ctx ${formatPct(s.stats.contextUsedPct)}`
					: "";
	// In auto / accept-edits / bypass modes Claude rarely asks, so say so on the key.
	const mode = s.permissionMode && s.permissionMode !== "default" ? MODE_LABEL[s.permissionMode] ?? s.permissionMode : "";
	const modeTag = mode ? `<rect x="6" y="4" width="${mode.length * 9 + 10}" height="16" rx="4" fill="#000" fill-opacity="0.35"/><text x="11" y="17" font-family="Arial,sans-serif" font-size="12" font-weight="700" fill="${st.fg}">${esc(mode)}</text>` : "";
	return keyFrame(bg, [
		unreadDot,
		modeTag,
		text(72, 36, fit(s.name ?? s.project, 11), 18, st.fg, 600),
		s.state === "running" ? spinner(now) : "",
		text(72, s.state === "running" ? 96 : 84, st.label, 26, st.fg, 800),
		text(72, 126, sub, 17, st.fg, 500, 0.85),
	]);
}

const MODE_LABEL: Record<string, string> = { auto: "AUTO", acceptEdits: "EDIT", bypassPermissions: "BYPASS", plan: "PLAN", dontAsk: "NOASK" };

export type StatMetric = "cost" | "context" | "fiveHour" | "sevenDay" | "tokens" | "lines" | "duration";
export const STAT_METRICS: StatMetric[] = ["cost", "context", "fiveHour", "sevenDay", "tokens", "lines", "duration"];

export function statValue(s: Session | undefined, metric: StatMetric): { label: string; value: string; pct?: number } {
	const st = s?.stats ?? {};
	switch (metric) {
		case "cost":
			return { label: "Cost", value: formatCost(st.costUsd) };
		case "context":
			return { label: s?.id === ALL_ID ? "Context max" : "Context", value: formatPct(st.contextUsedPct), pct: st.contextUsedPct };
		case "fiveHour":
			return { label: "5h limit", value: formatPct(st.fiveHourPct), pct: st.fiveHourPct };
		case "sevenDay":
			return { label: "7d limit", value: formatPct(st.sevenDayPct), pct: st.sevenDayPct };
		case "tokens":
			if (s?.id === ALL_ID) return { label: "Tokens", value: formatTokens(st.inputTokens) };
			// tokens currently in the context window / window size (same meaning for status line and transcript)
			return {
				label: "Context tokens",
				value: st.inputTokens === undefined ? "–" : `${formatTokens(st.inputTokens)}/${formatTokens(st.contextWindowSize)}`,
				pct: st.contextUsedPct,
			};
		case "lines":
			return { label: "Lines +/-", value: st.linesAdded === undefined ? "–" : `+${st.linesAdded}/-${st.linesRemoved ?? 0}` };
		case "duration":
			return { label: s?.id === ALL_ID ? "Total time" : "Duration", value: st.durationMs === undefined ? "–" : formatElapsed(st.durationMs) };
	}
}

/** Metrics that have data for this session (desktop app sessions have no rate limits / lines / duration). */
export function availableMetrics(s: Session | undefined): StatMetric[] {
	if (!s) return STAT_METRICS;
	const list = STAT_METRICS.filter((m) => statValue(s, m).value !== "–");
	return list.length ? list : STAT_METRICS;
}

/** Next metric when cycling, skipping ones without data. */
export function nextMetric(s: Session | undefined, current: StatMetric, step: number): StatMetric {
	const list = availableMetrics(s);
	const i = list.indexOf(current);
	const n = list.length;
	if (i < 0) return list[step > 0 ? 0 : n - 1];
	return list[(((i + step) % n) + n) % n];
}

export function pctColor(p?: number): string {
	if (p === undefined) return "#666";
	if (p >= 85) return "#e5484d";
	if (p >= 60) return "#f5a524";
	return "#3fb950";
}

/** Key image for a single statistic. */
export function statKeySvg(s: Session | undefined, metric: StatMetric): string {
	const v = statValue(s, metric);
	const bar =
		v.pct !== undefined
			? `<rect x="16" y="112" width="112" height="10" rx="5" fill="#333"/><rect x="16" y="112" width="${Math.max(4, Math.min(112, (112 * v.pct) / 100))}" height="10" rx="5" fill="${pctColor(v.pct)}"/>`
			: "";
	const size = v.value.length > 7 ? 24 : v.value.length > 5 ? 30 : 38;
	return keyFrame("#111", [
		text(72, 30, v.label, 17, "#9a9a9a", 600),
		text(72, 84, v.value, size, "#ffffff", 800),
		bar,
		v.pct === undefined && s ? text(72, 124, fit(s.name ?? s.project, 12), 14, "#777") : "",
	]);
}

/** Key image for the allow / deny action. Bright only while a permission request can be answered. */
export function decideKeySvg(s: Session | undefined, decision: "allow" | "deny", blink: boolean, requireHold: boolean): string {
	const allow = decision === "allow";
	const label = allow ? "許可" : "拒否";
	const active = !!s?.awaitingDecision;
	if (!active) {
		return keyFrame("#161616", [
			text(72, 82, label, 34, "#4a4a4a", 800),
			text(72, 118, requireHold ? "長押し" : "", 14, "#3a3a3a"),
		]);
	}
	const base = allow ? "#1e7a3c" : "#a11d2b";
	const detail = s!.pending ?? s!.currentTool ?? "";
	return keyFrame(blink ? lighten(base) : base, [
		text(72, 30, fit(s!.name ?? s!.project, 11), 15, "#ffffff", 600, 0.85),
		text(72, 80, label, 38, "#ffffff", 800),
		text(72, 108, fit(detail, 13), 14, "#ffffff", 500, 0.9),
		text(72, 130, requireHold ? "長押しで実行" : "", 13, "#ffffff", 400, 0.75),
	]);
}

/** Small square icon (48×48 in the layout) that shows the state colour, for the touch strip. */
export function stateIconSvg(s: Session | undefined): string {
	const st = s ? STATE_STYLE[s.state] : undefined;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect x="4" y="4" width="88" height="88" rx="20" fill="${st?.bg ?? "#2b2b2b"}"/><text x="48" y="60" font-family="Arial, sans-serif" font-size="${(st?.short.length ?? 0) > 5 ? 17 : (st?.short.length ?? 0) > 4 ? 20 : 26}" font-weight="800" fill="#fff" text-anchor="middle">${esc(st?.short ?? "—")}</text>${s?.unread ? '<circle cx="78" cy="18" r="10" fill="#fff"/>' : ""}</svg>`;
}

function keyFrame(bg: string, parts: string[]): string {
	return `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144"><rect width="144" height="144" fill="${bg}"/>${parts.join("")}</svg>`;
}

function text(x: number, y: number, s: string, size: number, fill: string, weight = 400, opacity = 1): string {
	return `<text x="${x}" y="${y}" font-family="'Segoe UI','Hiragino Sans','Yu Gothic',Arial,sans-serif" font-size="${size}" font-weight="${weight}" fill="${fill}" fill-opacity="${opacity}" text-anchor="middle">${esc(s)}</text>`;
}

function spinner(now: number): string {
	const angle = Math.floor(now / 500) % 8;
	let dots = "";
	for (let i = 0; i < 8; i++) {
		const a = (i * Math.PI) / 4;
		const op = ((i - angle + 8) % 8) / 8 + 0.12;
		dots += `<circle cx="${72 + Math.cos(a) * 11}" cy="${60 + Math.sin(a) * 11}" r="3" fill="#fff" fill-opacity="${op.toFixed(2)}"/>`;
	}
	return dots;
}

function lighten(hex: string): string {
	const n = parseInt(hex.slice(1), 16);
	const mix = (c: number) => Math.min(255, Math.round(c + (255 - c) * 0.35));
	const r = mix(n >> 16),
		g = mix((n >> 8) & 255),
		b = mix(n & 255);
	return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}
