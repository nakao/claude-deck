import {
	action,
	type DialAction,
	type DialDownEvent,
	type DialRotateEvent,
	type DidReceiveSettingsEvent,
	SingletonAction,
	type TouchTapEvent,
	type WillAppearEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";

import { changed, decide, focusClaudeApp, forget, matches, openViewer, resolveSession, store } from "../context";
import { fit, formatElapsed, nextMetric, pctColor, type StatMetric, STATE_STYLE, stateIconSvg, statValue, svgUrl } from "../render";
import type { Session } from "../store";

function slotNumber(settings: Settings): number | undefined {
	const n = Number(settings.slot);
	return settings.slot && settings.slot !== "auto" && Number.isInteger(n) && n > 0 ? n : undefined;
}

type Settings = { sessionId?: string; metric?: StatMetric; match?: string; slot?: string; press?: "viewer" | "app" };

/**
 * Stream Deck + dial / touch strip.
 * - Touch strip shows: session name + state, one statistic, and a bar (context / rate limit).
 * - Rotate: change the statistic.  Tap the strip: next session.  Push the dial: open the viewer.
 * - While Claude waits for permission: the strip shows the request, push = allow, long-touch the strip = deny.
 * When no session is pinned (or it ended), the dial follows the session that most needs attention.
 */
@action({ UUID: "dev.elgate.claude-code.dial" })
export class SessionDialAction extends SingletonAction<Settings> {
	constructor() {
		super();
		store.on("change", () => this.renderAll());
		setInterval(() => this.renderAll(), 1000); // elapsed timer
	}

	override async onWillAppear(ev: WillAppearEvent<Settings>): Promise<void> {
		forget(ev.action.id);
		if (!ev.action.isDial()) return;
		await ev.action.setFeedbackLayout("layouts/claude-dial.json");
		await ev.action.setTriggerDescription({
			rotate: "統計を切替",
			push: "応答を開く",
			touch: "次のセッション",
		});
		await this.render(ev.action, ev.payload.settings);
	}

	override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<Settings>): Promise<void> {
		// Settings changed in the Property Inspector: drop the session picked by tapping, so the new choice applies.
		const settings = ev.payload.settings;
		if (settings.sessionId) {
			settings.sessionId = undefined;
			await ev.action.setSettings(settings);
		}
		if (ev.action.isDial()) await this.render(ev.action, settings);
	}

	override onWillDisappear(ev: WillDisappearEvent<Settings>): void {
		forget(ev.action.id);
	}

	override async onDialRotate(ev: DialRotateEvent<Settings>): Promise<void> {
		const settings = ev.payload.settings;
		settings.metric = nextMetric(this.session(settings), settings.metric ?? "context", ev.payload.ticks);
		await ev.action.setSettings(settings);
		await this.render(ev.action, settings);
	}

	override async onTouchTap(ev: TouchTapEvent<Settings>): Promise<void> {
		const target = this.session(ev.payload.settings);
		if (ev.payload.hold && target?.awaitingDecision) {
			const ok = decide(target, "deny");
			if (!ok) await ev.action.showAlert();
			return;
		}
		const list = ev.payload.settings.match?.trim() ? store.list().filter((x) => matches(x, ev.payload.settings.match!)) : store.list();
		if (!list.length) return;
		const settings = ev.payload.settings;
		const i = list.findIndex((s) => s.id === settings.sessionId);
		// Cycle: auto → session 1 → session 2 → … → auto
		settings.sessionId = i + 1 < list.length ? list[i + 1].id : undefined;
		await ev.action.setSettings(settings);
		await this.render(ev.action, settings);
	}

	override async onDialDown(ev: DialDownEvent<Settings>): Promise<void> {
		const s = this.session(ev.payload.settings);
		if (s?.awaitingDecision) {
			if (!decide(s, "allow")) await ev.action.showAlert();
			return;
		}
		if (ev.payload.settings.press !== "viewer") await focusClaudeApp(s);
		else await openViewer(s);
	}

	private session(settings: Settings): Session | undefined {
		const pinned = settings.sessionId ? store.sessions.get(settings.sessionId) : undefined;
		if (pinned) return pinned;
		if (settings.slot === "all") return resolveSession(settings);
		if (!settings.match?.trim() && slotNumber(settings)) return store.list()[slotNumber(settings)! - 1];
		const pool = settings.match?.trim() ? store.list().filter((x) => matches(x, settings.match!)) : store.list();
		// follow a session that can be answered right now, else the one that needs attention most
		return pool.find((x) => x.awaitingDecision) ?? store.mostUrgent(pool);
	}

	private renderAll(): void {
		for (const a of this.actions) if (a.isDial()) void a.getSettings().then((st) => this.render(a, st));
	}

	private async render(a: DialAction<Settings>, settings: Settings): Promise<void> {
		const s = this.session(settings);
		const metric = settings.metric ?? "context";
		const v = statValue(s, metric);
		const pinned = (!!settings.sessionId && store.sessions.has(settings.sessionId)) || settings.slot === "all" || (!settings.match?.trim() && !!slotNumber(settings));
		const state = s ? STATE_STYLE[s.state] : undefined;
		const elapsed = s && (s.state === "running" || s.state === "permission" || s.state === "input") ? ` ${formatElapsed(Date.now() - s.stateSince)}` : "";
		const feedback = {
			title: s ? `${pinned ? "" : "★ "}${fit(s.name ?? s.project, 16)}` : "Claude Code",
			icon: svgUrl(stateIconSvg(s)),
			value: v.value,
			sub: s ? `${state!.label}${elapsed} · ${v.label}` : "セッションなし",
			indicator: { value: Math.round(v.pct ?? s?.stats.contextUsedPct ?? 0), bar_fill_c: pctColor(v.pct ?? s?.stats.contextUsedPct) },
		};
		if (s?.awaitingDecision) {
			Object.assign(feedback, {
				title: `許可待ち · ${fit(s.name ?? s.project, 12)}`,
				value: fit(s.currentTool ?? (s.pending ?? "").split(":")[0] ?? "", 9),
				sub: fit(`${s.pending ?? ""}`.replace(/^[^:]*:\s*/, ""), 20),
				indicator: { value: 100, bar_fill_c: Math.floor(Date.now() / 1000) % 2 ? "#1e7a3c" : "#3fb950" },
			});
		}
		const triggers = s?.awaitingDecision ? "decide" : "normal";
		if (changed(a.id + ":tr", triggers)) {
			await a.setTriggerDescription(
				s?.awaitingDecision
					? { push: "許可する", touch: "長押しで拒否", rotate: "統計を切替" }
					: { rotate: "統計を切替", push: "応答を開く", touch: "次のセッション" },
			);
		}
		const key = JSON.stringify(feedback);
		if (changed(a.id + ":fb", key)) await a.setFeedback(feedback);
	}
}
