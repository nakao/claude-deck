import fs from "node:fs";

import type { SessionStats } from "./store";

/**
 * Reads token usage from a Claude Code transcript (JSONL) so that stats are available even when
 * Claude Code has no status line (e.g. the Claude desktop app). Cost is an estimate at API list prices.
 */

type Price = { input: number; output: number; cacheRead: number; cacheWrite: number; context: number };

// USD per 1M tokens (list prices, 2026-11). Cache write = 1.25x input (5-minute cache).
const P = (input: number, output: number, cacheRead = input * 0.1, context = 1_000_000): Price => ({
	input,
	output,
	cacheRead,
	cacheWrite: input * 1.25,
	context,
});
const PRICES: [RegExp, Price][] = [
	[/fable-5-2|mythos-5-2/, P(8, 40, 0.2)],
	[/fable|mythos/, P(10, 50)],
	[/opus-5-5/, P(4, 20, 0.2)],
	[/opus-(5|4-[678])/, P(5, 25)],
	[/opus/, P(15, 75, 1.5, 200_000)],
	[/sonnet-5-5/, P(2, 10, 0.1)],
	[/sonnet-5/, P(2, 10)],
	[/sonnet-4-6/, P(3, 15)],
	[/sonnet/, P(3, 15, 0.3, 200_000)],
	[/haiku-5-5/, P(0.1, 0.5)],
	[/haiku/, P(1, 5, 0.1, 200_000)],
];
export function priceFor(model?: string): Price | undefined {
	if (!model) return undefined;
	return PRICES.find(([re]) => re.test(model))?.[1];
}

type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };

export type TranscriptTotals = {
	/** Session title (custom name from /rename, or the AI-generated title), when the transcript has one. */
	title?: string;
	model?: string;
	costUsd: number;
	inputTokens: number;
	outputTokens: number;
	contextTokens?: number;
	lastOutputTokens?: number;
	contextWindowSize?: number;
	contextUsedPct?: number;
};

/** Incremental reader: remembers how far each transcript was read, and per-message usage (streamed entries repeat ids). */
export class TranscriptReader {
	private state = new Map<string, { offset: number; rest: string; byId: Map<string, { model?: string; usage: Usage; sidechain: boolean }>; last?: { model?: string; usage: Usage }; title?: string; customTitle?: string }>();

	read(path: string): TranscriptTotals | undefined {
		let st = this.state.get(path);
		if (!st) {
			st = { offset: 0, rest: "", byId: new Map() };
			this.state.set(path, st);
		}
		let size: number;
		try {
			size = fs.statSync(path).size;
		} catch {
			return undefined;
		}
		if (size < st.offset) {
			// file was rewritten
			st.offset = 0;
			st.rest = "";
			st.byId.clear();
			st.last = undefined;
		}
		if (size > st.offset) {
			const fd = fs.openSync(path, "r");
			try {
				const buf = Buffer.alloc(size - st.offset);
				fs.readSync(fd, buf, 0, buf.length, st.offset);
				st.offset = size;
				const text = st.rest + buf.toString("utf8");
				const lines = text.split("\n");
				st.rest = lines.pop() ?? "";
				for (const line of lines) this.ingest(st, line);
			} finally {
				fs.closeSync(fd);
			}
		}
		return this.totals(st);
	}

	private ingest(st: NonNullable<ReturnType<typeof this.state.get>>, line: string): void {
		if (line.includes('"custom-title"') || line.includes('"ai-title"') || line.includes('"summary"')) {
			try {
				const t = JSON.parse(line) as { type?: string; customTitle?: string; aiTitle?: string; title?: string; summary?: string };
				if (t.type === "custom-title" && t.customTitle) st.customTitle = t.customTitle;
				else if (t.type === "ai-title" && (t.aiTitle ?? t.title)) st.title = t.aiTitle ?? t.title;
				else if (t.type === "summary" && t.summary && !st.title) st.title = t.summary;
			} catch {
				/* ignore */
			}
		}
		if (!line.includes('"usage"')) return;
		let e: { type?: string; isSidechain?: boolean; requestId?: string; uuid?: string; message?: { id?: string; model?: string; usage?: Usage } };
		try {
			e = JSON.parse(line);
		} catch {
			return;
		}
		if (e.type !== "assistant" || !e.message?.usage) return;
		const id = e.message.id ?? e.requestId ?? e.uuid ?? String(st.byId.size);
		const entry = { model: e.message.model, usage: e.message.usage, sidechain: !!e.isSidechain };
		st.byId.set(id, entry);
		if (!entry.sidechain && entry.model !== "<synthetic>") st.last = entry;
	}

	private totals(st: NonNullable<ReturnType<typeof this.state.get>>): TranscriptTotals {
		let cost = 0,
			input = 0,
			output = 0;
		for (const { model, usage: u } of st.byId.values()) {
			const inTok = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
			input += inTok;
			output += u.output_tokens ?? 0;
			const p = priceFor(model);
			if (p) {
				cost +=
					((u.input_tokens ?? 0) * p.input +
						(u.cache_read_input_tokens ?? 0) * p.cacheRead +
						(u.cache_creation_input_tokens ?? 0) * p.cacheWrite +
						(u.output_tokens ?? 0) * p.output) /
					1_000_000;
			}
		}
		const last = st.last;
		const t: TranscriptTotals = { title: st.customTitle ?? st.title, model: last?.model, costUsd: cost, inputTokens: input, outputTokens: output };
		if (last) {
			const u = last.usage;
			t.lastOutputTokens = u.output_tokens ?? 0;
			t.contextTokens = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0);
			t.contextWindowSize = priceFor(last.model)?.context ?? 200_000;
			if (t.contextTokens > t.contextWindowSize) t.contextWindowSize = 1_000_000;
			t.contextUsedPct = (100 * t.contextTokens) / t.contextWindowSize;
		}
		return t;
	}
}

/** Display name like "Opus 5.5" from "claude-opus-5-5". */
export function modelDisplayName(id?: string): string | undefined {
	const m = id?.match(/claude-([a-z]+)-(\d+)(?:-(\d+))?/);
	if (!m) return id;
	return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] && m[3].length <= 2 ? "." + m[3] : ""}`;
}

export function toStats(t: TranscriptTotals): Partial<SessionStats> {
	return {
		model: modelDisplayName(t.model),
		costUsd: t.costUsd,
		// same meaning as the status line's context_window.total_input_tokens: tokens currently in context
		inputTokens: t.contextTokens,
		outputTokens: t.lastOutputTokens,
		contextUsedPct: t.contextUsedPct,
		contextWindowSize: t.contextWindowSize,
	};
}
