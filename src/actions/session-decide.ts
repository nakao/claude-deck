import { action, type KeyAction, type KeyDownEvent, type KeyUpEvent, type DidReceiveSettingsEvent, SingletonAction, type WillAppearEvent, type WillDisappearEvent } from "@elgato/streamdeck";

import { changed, decide, decisionTarget, forget, store } from "../context";
import { decideKeySvg, svgUrl } from "../render";

type Settings = { slot?: string; match?: string; decision?: "allow" | "deny"; requireHold?: boolean };

const HOLD_MS = 600;

/**
 * Key that answers a pending permission request ("allow" or "deny", chosen in the key's settings).
 * Lights up only while Claude is waiting for permission; dark otherwise.
 * Optional: require a long press (≥ 0.6 s) to avoid accidental approvals.
 */
@action({ UUID: "dev.elgate.claude-code.decide" })
export class SessionDecideAction extends SingletonAction<Settings> {
	private downAt = new Map<string, number>();
	private blink = false;

	constructor() {
		super();
		store.on("change", () => this.renderAll());
		setInterval(() => {
			this.blink = !this.blink;
			this.renderAll();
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
		this.downAt.set(ev.action.id, Date.now());
		if (!ev.payload.settings.requireHold) await this.fire(ev.action, ev.payload.settings);
	}

	override async onKeyUp(ev: KeyUpEvent<Settings>): Promise<void> {
		const down = this.downAt.get(ev.action.id);
		this.downAt.delete(ev.action.id);
		if (!ev.payload.settings.requireHold) return;
		if (down !== undefined && Date.now() - down >= HOLD_MS) await this.fire(ev.action, ev.payload.settings);
		else await ev.action.showAlert();
	}

	private async fire(a: KeyAction<Settings>, settings: Settings): Promise<void> {
		const ok = decide(decisionTarget(settings), settings.decision ?? "allow");
		await (ok ? a.showOk() : a.showAlert());
	}

	private renderAll(): void {
		for (const a of this.actions) if (a.isKey()) void a.getSettings().then((st) => this.render(a, st));
	}

	private async render(a: KeyAction<Settings>, settings: Settings): Promise<void> {
		const img = svgUrl(decideKeySvg(decisionTarget(settings), settings.decision ?? "allow", this.blink, !!settings.requireHold));
		if (changed(a.id + ":img", img)) await a.setImage(img);
	}
}
