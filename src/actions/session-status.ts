import { action, type KeyAction, type KeyDownEvent, type DidReceiveSettingsEvent, SingletonAction, type WillAppearEvent, type WillDisappearEvent } from "@elgato/streamdeck";

import { changed, focusClaudeApp, forget, openViewer, resolveSession, slotLabel, store } from "../context";
import { statusKeySvg, svgUrl } from "../render";

type Settings = { slot?: string; match?: string; press?: "viewer" | "app" };

/**
 * Key that shows the agent state of a Claude Code session.
 * Press: open the viewer for that session (shows the waiting request / last response) and mark it read.
 */
@action({ UUID: "dev.elgate.claude-code.status" })
export class SessionStatusAction extends SingletonAction<Settings> {
	private blink = false;

	constructor() {
		super();
		store.on("change", () => this.renderAll());
		// Animate spinner / blink while something is running or waiting.
		setInterval(() => {
			this.blink = !this.blink;
			this.renderAll(true);
		}, 500);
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
		const s = resolveSession(ev.payload.settings);
		if (ev.payload.settings.press !== "viewer") await focusClaudeApp(s);
		else await openViewer(s);
	}

	private renderAll(animatedOnly = false): void {
		for (const a of this.actions) {
			if (!a.isKey()) continue;
			void a.getSettings().then((settings) => {
				const s = resolveSession(settings);
				if (animatedOnly && !(s && ["running", "permission", "input"].includes(s.state))) return;
				return this.render(a, settings);
			});
		}
	}

	private async render(a: KeyAction<Settings>, settings: Settings): Promise<void> {
		const s = resolveSession(settings);
		const img = svgUrl(statusKeySvg(s, Date.now(), this.blink, slotLabel(settings)));
		if (changed(a.id + ":img", img)) await a.setImage(img);
	}
}
