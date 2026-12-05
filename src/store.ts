import { EventEmitter } from "node:events";

/**
 * Agent state of one Claude Code session, as seen from hooks.
 *
 * - `idle`: session open, nothing in progress (after SessionStart).
 * - `running`: Claude is working (after UserPromptSubmit / tool use).
 * - `permission`: Claude is waiting for the user to approve a tool call.
 * - `input`: Claude is waiting for the user's input (idle prompt, question, elicitation).
 * - `done`: Claude finished its turn. `unread` tells whether the user has looked at it.
 * - `error`: the turn ended because of an API error.
 */
export type AgentState = "idle" | "running" | "permission" | "input" | "done" | "error";

export type SessionStats = {
	model?: string;
	costUsd?: number;
	durationMs?: number;
	apiDurationMs?: number;
	linesAdded?: number;
	linesRemoved?: number;
	contextUsedPct?: number;
	contextWindowSize?: number;
	inputTokens?: number;
	outputTokens?: number;
	fiveHourPct?: number;
	fiveHourResetsAt?: number;
	sevenDayPct?: number;
	sevenDayResetsAt?: number;
	version?: string;
};

export type Session = {
	id: string;
	name?: string;
	cwd?: string;
	project: string;
	state: AgentState;
	unread: boolean;
	startedAt: number;
	updatedAt: number;
	/** When the current state began (used for the elapsed timer on keys). */
	stateSince: number;
	/** Message of the pending notification / permission request. */
	pending?: string;
	currentTool?: string;
	transcriptPath?: string;
	/** Claude Code permission mode from the last hook ("default", "auto", "acceptEdits", "plan", ...). */
	permissionMode?: string;
	/** True while a PermissionRequest is held open by the plugin and can be answered from Stream Deck. */
	awaitingDecision?: boolean;
	/** Last time the status line bridge sent stats (status line data wins over transcript estimates). */
	statusLineAt?: number;
	/** Where the stats came from: Claude Code's status line (exact) or the transcript (estimated cost). */
	statsSource?: "statusline" | "transcript";
	stats: SessionStats;
	/** A session the desktop app runs for a project thread (Remote Control child). Shown with a ☁ mark; the app has no link to open it. */
	helper?: boolean;
	/** A session of the Claude desktop app. The app ends and resumes these on its own, so SessionEnd does not remove them. */
	desktop?: boolean;
};

/** JSON body that Claude Code posts to an HTTP hook. Only the fields we use are typed. */
export type HookInput = {
	hook_event_name?: string;
	session_id?: string;
	cwd?: string;
	transcript_path?: string;
	prompt?: string;
	message?: string;
	title?: string;
	notification_type?: string;
	tool_name?: string;
	tool_input?: Record<string, unknown>;
	last_assistant_message?: string;
	source?: string;
	reason?: string;
	error?: unknown;
	agent_id?: string;
	[key: string]: unknown;
};

/** JSON that Claude Code pipes into the status line command (forwarded by bridge/statusline.mjs). */
export type StatusLineInput = {
	session_id?: string;
	session_name?: string;
	cwd?: string;
	transcript_path?: string;
	version?: string;
	model?: { id?: string; display_name?: string };
	workspace?: { current_dir?: string; project_dir?: string };
	cost?: {
		total_cost_usd?: number;
		total_duration_ms?: number;
		total_api_duration_ms?: number;
		total_lines_added?: number;
		total_lines_removed?: number;
	};
	context_window?: {
		total_input_tokens?: number;
		total_output_tokens?: number;
		context_window_size?: number;
		used_percentage?: number;
	};
	rate_limits?: {
		five_hour?: { used_percentage?: number; resets_at?: number };
		seven_day?: { used_percentage?: number; resets_at?: number };
	};
};

/** Priority used to pick "the session that needs you most". Higher wins. */
const PRIORITY: Record<AgentState, number> = {
	permission: 50,
	input: 40,
	error: 35,
	done: 30,
	running: 20,
	idle: 10,
};

const MAX_TEXT = 20_000;
const clip = (s: string | undefined): string | undefined => (s && s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + "\n…" : s);

/**
 * In-memory store of Claude Code sessions. Emits `change` whenever anything visible changes.
 */
/** Only read Claude Code transcripts (*.jsonl): the path comes from an HTTP request. */
export function isTranscriptPath(p: unknown): p is string {
	return typeof p === "string" && /\.jsonl$/i.test(p) && !p.includes("\0");
}

export class SessionStore extends EventEmitter {
	readonly sessions = new Map<string, Session>();
	/** Start time of sessions that ended, so a resumed session keeps its place ("n番目"). */
	private readonly firstSeen = new Map<string, number>();

	constructor(private readonly now: () => number = Date.now) {
		super();
	}

	private ensure(id: string, cwd?: string): Session {
		let s = this.sessions.get(id);
		if (!s) {
			const t = this.now();
			s = {
				id,
				cwd,
				project: projectName(cwd),
				state: "idle",
				unread: false,
				startedAt: this.firstSeen.get(id) ?? t,
				updatedAt: t,
				stateSince: t,
				stats: {},
			};
			this.sessions.set(id, s);
		}
		if (cwd && cwd !== s.cwd) {
			s.cwd = cwd;
			s.project = projectName(cwd);
		}
		return s;
	}

	private setState(s: Session, state: AgentState): void {
		if (s.state !== state) {
			s.state = state;
			s.stateSince = this.now();
		}
	}

	/** Applies one hook event. Returns the affected session, if any. */
	applyHook(input: HookInput): Session | undefined {
		const id = input.session_id;
		const event = input.hook_event_name;
		if (!id || !event) return undefined;

		// Hooks fired inside subagents describe the subagent, not the main agent: keep the main state.
		if (input.agent_id && event !== "SubagentStop") {
			const s = this.sessions.get(id);
			if (s) {
				s.updatedAt = this.now();
				this.emit("change", s);
			}
			return s;
		}

		if (event === "SessionEnd") {
			const s = this.sessions.get(id);
			if (s?.desktop) {
				// still listed in the app's sidebar: keep it, just idle
				this.setState(s, s.state === "done" && s.unread ? "done" : "idle");
				s.pending = undefined;
				s.currentTool = undefined;
				s.updatedAt = this.now();
				this.emit("change", s);
				return s;
			}
			// The desktop app ends and resumes the same session id (e.g. when it is idle); keep its place in the order.
			if (s) this.firstSeen.set(id, s.startedAt);
			this.sessions.delete(id);
			this.emit("change", s);
			return s;
		}

		const s = this.ensure(id, input.cwd);
		s.updatedAt = this.now();
		if (isTranscriptPath(input.transcript_path)) s.transcriptPath = input.transcript_path;
		if (typeof input.permission_mode === "string") s.permissionMode = input.permission_mode;

		switch (event) {
			case "SessionStart":
				this.setState(s, "idle");
				s.pending = undefined;
				break;
			case "UserPromptSubmit":
				this.setState(s, "running");
				s.pending = undefined;
				s.currentTool = undefined;
				s.unread = false;
				break;
			case "PreToolUse":
				this.setState(s, "running");
				s.currentTool = input.tool_name;
				s.pending = undefined;
				break;
			case "PostToolUse":
			case "PostToolUseFailure":
				this.setState(s, "running");
				s.currentTool = undefined;
				s.pending = undefined;
				break;
			case "PermissionRequest":
				this.setState(s, "permission");
				s.pending = describeTool(input);
				s.unread = true;
				break;
			case "Notification": {
				const type = input.notification_type ?? "";
				if (type === "permission_prompt") {
					this.setState(s, "permission");
				} else if (["idle_prompt", "agent_needs_input", "elicitation_dialog", "elicitation_url_dialog"].includes(type)) {
					// idle_prompt arrives after a finished turn has been sitting unanswered; keep "done" if unread.
					if (!(type === "idle_prompt" && s.state === "done")) this.setState(s, "input");
				} else {
					break;
				}
				s.pending = clip(input.message ?? input.title);
				s.unread = true;
				break;
			}
			case "Stop":
				this.setState(s, "done");
				s.currentTool = undefined;
				s.pending = undefined;
				s.unread = true;
				break;
			case "StopFailure":
				this.setState(s, "error");
				s.currentTool = undefined;
				s.pending = clip(typeof input.error === "string" ? input.error : (input.message ?? "API error"));
				s.unread = true;
				break;
			default:
				break;
		}
		this.emit("change", s);
		this.emit("hook", s, event);
		return s;
	}

	/** Applies stats estimated from the transcript, unless the status line reported recently. */
	applyTranscriptStats(id: string, stats: Partial<SessionStats>): void {
		const s = this.sessions.get(id);
		if (!s) return;
		if (s.statusLineAt !== undefined && this.now() - s.statusLineAt < 5 * 60 * 1000) return;
		for (const [k, v] of Object.entries(stats)) if (v !== undefined) (s.stats as Record<string, unknown>)[k] = v;
		s.statsSource = "transcript";
		this.emit("change", s);
	}

	setAwaitingDecision(id: string, waiting: boolean): void {
		const s = this.sessions.get(id);
		if (s && !!s.awaitingDecision !== waiting) {
			s.awaitingDecision = waiting;
			this.emit("change", s);
		}
	}

	/** After the user answered a permission request from Stream Deck. */
	resolvePermission(id: string, state: AgentState): void {
		const s = this.sessions.get(id);
		if (!s) return;
		this.setState(s, state);
		s.pending = undefined;
		s.unread = false;
		s.updatedAt = this.now();
		this.emit("change", s);
	}

	/** Session title from the transcript; the status line's session_name wins when present. */
	setTitle(id: string, title: string | undefined): void {
		const s = this.sessions.get(id);
		if (s?.helper && title) title = `☁ ${title}`;
		if (!s || !title || s.statsSource === "statusline" || s.name === title) return;
		s.name = title;
		this.emit("change", s);
	}

	remove(id: string): boolean {
		const ok = this.sessions.delete(id);
		if (ok) this.emit("change", undefined);
		return ok;
	}

	/** Applies a status line payload (stats only; it does not change the agent state). */
	applyStatusLine(input: StatusLineInput): Session | undefined {
		if (!input.session_id) return undefined;
		const s = this.ensure(input.session_id, input.workspace?.current_dir ?? input.cwd);
		s.updatedAt = this.now();
		s.statusLineAt = this.now();
		s.statsSource = "statusline";
		if (input.session_name) s.name = input.session_name;
		if (isTranscriptPath(input.transcript_path)) s.transcriptPath = input.transcript_path;
		const st = s.stats;
		st.model = input.model?.display_name ?? input.model?.id ?? st.model;
		st.version = input.version ?? st.version;
		const c = input.cost;
		if (c) {
			st.costUsd = c.total_cost_usd ?? st.costUsd;
			st.durationMs = c.total_duration_ms ?? st.durationMs;
			st.apiDurationMs = c.total_api_duration_ms ?? st.apiDurationMs;
			st.linesAdded = c.total_lines_added ?? st.linesAdded;
			st.linesRemoved = c.total_lines_removed ?? st.linesRemoved;
		}
		const cw = input.context_window;
		if (cw) {
			st.contextUsedPct = cw.used_percentage ?? st.contextUsedPct;
			st.contextWindowSize = cw.context_window_size ?? st.contextWindowSize;
			st.inputTokens = cw.total_input_tokens ?? st.inputTokens;
			st.outputTokens = cw.total_output_tokens ?? st.outputTokens;
		}
		const rl = input.rate_limits;
		if (rl) {
			st.fiveHourPct = rl.five_hour?.used_percentage ?? st.fiveHourPct;
			st.fiveHourResetsAt = rl.five_hour?.resets_at ?? st.fiveHourResetsAt;
			st.sevenDayPct = rl.seven_day?.used_percentage ?? st.sevenDayPct;
			st.sevenDayResetsAt = rl.seven_day?.resets_at ?? st.sevenDayResetsAt;
		}
		this.emit("change", s);
		return s;
	}

	markRead(id: string): void {
		const s = this.sessions.get(id);
		if (s && s.unread) {
			s.unread = false;
			this.emit("change", s);
		}
	}

	/** Sessions ordered by start time (stable "slots" for keys). */
	list(): Session[] {
		return [...this.sessions.values()].sort((a, b) => a.startedAt - b.startedAt);
	}

	/** The session that most needs attention: waiting > unread done > running > idle, newest first. */
	mostUrgent(among: Session[] = this.list()): Session | undefined {
		const score = (s: Session) => PRIORITY[s.state] + (s.unread ? 5 : 0) - (s.state === "done" && !s.unread ? 15 : 0);
		return [...among].sort((a, b) => score(b) - score(a) || b.updatedAt - a.updatedAt)[0];
	}

	/** Drops sessions that have not been heard from for `maxAgeMs` (crashed terminals never send SessionEnd). */
	prune(maxAgeMs: number): void {
		const limit = this.now() - maxAgeMs;
		let changed = false;
		for (const [id, s] of this.sessions) {
			if (s.updatedAt < limit) {
				this.sessions.delete(id);
				changed = true;
			}
		}
		if (changed) this.emit("change", undefined);
	}

	setHelper(id: string, helper: boolean): void {
		const s = this.sessions.get(id);
		if (!s || s.helper === helper) return;
		s.helper = helper;
		if (helper && s.name && !s.name.startsWith("☁")) s.name = `☁ ${s.name}`;
		if (helper && !s.name) s.name = `☁ ${s.project}`;
		this.emit("change", s);
	}

	setDesktop(id: string): void {
		const s = this.sessions.get(id);
		if (s) s.desktop = true;
	}

	toJSON(): Session[] {
		return [...this.sessions.values()];
	}

	load(sessions: Session[]): void {
		for (const s of sessions) {
			if (!s || !s.id) continue;
			// older versions saved the last prompt / response: drop them
			const { lastPrompt: _p, lastResponse: _r, ...rest } = s as Session & { lastPrompt?: string; lastResponse?: string };
			if (rest.helper && !rest.name?.startsWith("☁")) rest.name = `☁ ${rest.name ?? rest.project}`;
			this.sessions.set(s.id, { ...rest, stats: s.stats ?? {} });
		}
	}
}

export function projectName(cwd?: string): string {
	if (!cwd) return "claude";
	const parts = cwd.split(/[\\/]+/).filter(Boolean);
	return parts[parts.length - 1] || "claude";
}

function describeTool(input: HookInput): string {
	const tool = input.tool_name ?? "tool";
	const ti = input.tool_input ?? {};
	const detail = (ti.command ?? ti.file_path ?? ti.url ?? ti.pattern ?? ti.description) as string | undefined;
	return detail ? `${tool}: ${String(detail).slice(0, 500)}` : `${tool} の実行許可を待っています`;
}
