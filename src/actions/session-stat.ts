import { action, type KeyAction, type KeyDownEvent, type DidReceiveSettingsEvent, SingletonAction, type WillAppearEvent, type WillDisappearEvent } from "@elgato/streamdeck";

import { changed, forget, resolveSession, store } from "../context";
import { nextMetric, type StatMetric, statKeySvg, svgUrl } from "../render";

type Settings = { slot?: string; match?: string; metric?: StatMetric };

/**
 * Key that shows one statistic (cost, context %, rate limits, tokens…) of a Claude Code session.
 * Press: cycle to the next statistic.
 */
@action({ UUID: "dev.elgate.claude-code.stat" })
export class SessionStatAction extends SingletonAction<Settings> {
	constructor() {
		super();
		store.on("change", () => {
			for (const a of this.actions) if (a.isKey()) void a.getSettings().then((st) => this.render(a, st));
		});
	}

	override async onWillAppear(ev: WillAppearEvent<Settings>): Promise<void> {
		forget(ev.action.id);
		if (ev.action.isKey()) await this.render(ev.action, ev.payload.settings);
	}

	/** Settings changed in the property inspector: redraw right away (also while Claude is idle). */
	override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<Settings>): Promise<void> {
		if (ev.action.isKey()) await this.render(ev.action, ev.payload.settings);
	}

	override onWillDisappear(ev: WillDisappearEvent<Settings>): void {
		forget(ev.action.id);
	}

	override async onKeyDown(ev: KeyDownEvent<Settings>): Promise<void> {
		const settings = ev.payload.settings;
		settings.metric = nextMetric(resolveSession(settings), settings.metric ?? "cost", 1);
		await ev.action.setSettings(settings);
		await this.render(ev.action, settings);
	}

	private async render(a: KeyAction<Settings>, settings: Settings): Promise<void> {
		const img = svgUrl(statKeySvg(resolveSession(settings), settings.metric ?? "cost"));
		if (changed(a.id + ":img", img)) await a.setImage(img);
	}
}
