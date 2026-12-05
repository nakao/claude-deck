import {
	action,
	type DialAction,
	type DialDownEvent,
	type DialRotateEvent,
	SingletonAction,
	type TouchTapEvent,
	type WillAppearEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";

import { changed, forget, openViewer, store } from "../context";
import { fit, formatElapsed, pctColor, STAT_METRICS, type StatMetric, STATE_STYLE, stateIconSvg, statValue, svgUrl } from "../render";
import type { Session } from "../store";

type Settings = { sessionId?: string; metric?: StatMetric };

/**
 * Stream Deck + dial / touch strip.
 * - Touch strip shows: session name + state, one statistic, and a bar (context / rate limit).
 * - Rotate: change the statistic.  Tap the strip: next session.  Push the dial: open the viewer.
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

	override onWillDisappear(ev: WillDisappearEvent<Settings>): void {
		forget(ev.action.id);
	}

	override async onDialRotate(ev: DialRotateEvent<Settings>): Promise<void> {
		const settings = ev.payload.settings;
		const n = STAT_METRICS.length;
		const i = STAT_METRICS.indexOf(settings.metric ?? "context");
		settings.metric = STAT_METRICS[(((i + ev.payload.ticks) % n) + n) % n];
		await ev.action.setSettings(settings);
		await this.render(ev.action, settings);
	}

	override async onTouchTap(ev: TouchTapEvent<Settings>): Promise<void> {
		const list = store.list();
		if (!list.length) return;
		const settings = ev.payload.settings;
		const i = list.findIndex((s) => s.id === settings.sessionId);
		// Cycle: auto → session 1 → session 2 → … → auto
		settings.sessionId = i + 1 < list.length ? list[i + 1].id : undefined;
		await ev.action.setSettings(settings);
		await this.render(ev.action, settings);
	}

	override async onDialDown(ev: DialDownEvent<Settings>): Promise<void> {
		await openViewer(this.session(ev.payload.settings));
	}

	private session(settings: Settings): Session | undefined {
		return (settings.sessionId && store.sessions.get(settings.sessionId)) || store.mostUrgent();
	}

	private renderAll(): void {
		for (const a of this.actions) if (a.isDial()) void a.getSettings().then((st) => this.render(a, st));
	}

	private async render(a: DialAction<Settings>, settings: Settings): Promise<void> {
		const s = this.session(settings);
		const metric = settings.metric ?? "context";
		const v = statValue(s, metric);
		const pinned = !!settings.sessionId && store.sessions.has(settings.sessionId);
		const state = s ? STATE_STYLE[s.state] : undefined;
		const elapsed = s && (s.state === "running" || s.state === "permission" || s.state === "input") ? ` ${formatElapsed(Date.now() - s.stateSince)}` : "";
		const feedback = {
			title: s ? `${pinned ? "" : "★ "}${fit(s.name ?? s.project, 16)}` : "Claude Code",
			icon: svgUrl(stateIconSvg(s)),
			value: v.value,
			sub: s ? `${state!.label}${elapsed} · ${v.label}` : "セッションなし",
			indicator: { value: Math.round(v.pct ?? s?.stats.contextUsedPct ?? 0), bar_fill_c: pctColor(v.pct ?? s?.stats.contextUsedPct) },
		};
		const key = JSON.stringify(feedback);
		if (changed(a.id + ":fb", key)) await a.setFeedback(feedback);
	}
}
