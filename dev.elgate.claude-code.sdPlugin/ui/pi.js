// Minimal property inspector for Claude Deck (no external files: works offline).
// Implements the few sdpi-components tags the pages use (sdpi-item / -select / -textfield / -checkbox)
// and the Stream Deck property inspector websocket protocol (register, setSettings, didReceiveSettings).
(() => {
	const style = document.createElement("style");
	style.textContent = `
body{margin:0;padding:8px 4px;background:#2d2d2d;color:#d8d8d8;font:9pt/1.4 "Segoe UI","Hiragino Sans","Meiryo",system-ui,sans-serif}
sdpi-item{display:flex;align-items:flex-start;margin:0 0 8px}
sdpi-item>.lbl{flex:0 0 94px;padding:5px 8px 0 0;text-align:right;color:#969696}
sdpi-item>.val{flex:1;min-width:0}
select,input[type=text]{width:100%;box-sizing:border-box;background:#3d3d3d;color:#d8d8d8;border:0;border-radius:3px;padding:5px 6px;font:inherit}
select:focus,input:focus{outline:1px solid #6c8ebf}
label.cb{display:flex;align-items:center;gap:6px;padding-top:4px}
`;
	document.head.appendChild(style);

	let ws, context, settings = {};
	const fields = [];

	function save(key, value) {
		settings[key] = value;
		if (ws && ws.readyState === 1) ws.send(JSON.stringify({ event: "setSettings", context, payload: settings }));
	}
	function refresh() {
		for (const f of fields) f.load(settings[f.key]);
	}

	customElements.define("sdpi-item", class extends HTMLElement {
		connectedCallback() {
			if (this.querySelector(":scope>.val")) return;
			const lbl = document.createElement("div");
			lbl.className = "lbl";
			lbl.textContent = this.getAttribute("label") || "";
			const val = document.createElement("div");
			val.className = "val";
			while (this.firstChild) val.appendChild(this.firstChild);
			this.append(lbl, val);
		}
	});

	customElements.define("sdpi-select", class extends HTMLElement {
		connectedCallback() {
			if (this.sel) return;
			const sel = (this.sel = document.createElement("select"));
			for (const o of [...this.querySelectorAll("option")]) sel.appendChild(o);
			this.appendChild(sel);
			const key = this.getAttribute("setting"), def = this.getAttribute("default");
			sel.addEventListener("change", () => save(key, sel.value));
			fields.push({ key, load: (v) => (sel.value = v ?? def ?? sel.options[0]?.value ?? "") });
			refresh();
		}
	});

	customElements.define("sdpi-textfield", class extends HTMLElement {
		connectedCallback() {
			if (this.inp) return;
			const inp = (this.inp = document.createElement("input"));
			inp.type = "text";
			inp.placeholder = this.getAttribute("placeholder") || "";
			this.appendChild(inp);
			const key = this.getAttribute("setting");
			let t;
			inp.addEventListener("input", () => {
				clearTimeout(t);
				t = setTimeout(() => save(key, inp.value), 300);
			});
			fields.push({ key, load: (v) => { if (document.activeElement !== inp) inp.value = v ?? ""; } });
			refresh();
		}
	});

	customElements.define("sdpi-checkbox", class extends HTMLElement {
		connectedCallback() {
			if (this.cb) return;
			const label = document.createElement("label");
			label.className = "cb";
			const cb = (this.cb = document.createElement("input"));
			cb.type = "checkbox";
			label.append(cb, document.createTextNode(this.getAttribute("label") || ""));
			this.appendChild(label);
			const key = this.getAttribute("setting");
			cb.addEventListener("change", () => save(key, cb.checked));
			fields.push({ key, load: (v) => (cb.checked = !!v) });
			refresh();
		}
	});

	// Called by Stream Deck when the property inspector opens.
	window.connectElgatoStreamDeckSocket = (port, uuid, registerEvent, _info, actionInfo) => {
		context = uuid;
		try {
			settings = JSON.parse(actionInfo).payload.settings || {};
		} catch {
			settings = {};
		}
		refresh();
		ws = new WebSocket(`ws://127.0.0.1:${port}`);
		ws.onopen = () => ws.send(JSON.stringify({ event: registerEvent, uuid }));
		ws.onmessage = (e) => {
			const m = JSON.parse(e.data);
			if (m.event === "didReceiveSettings") {
				settings = m.payload.settings || {};
				refresh();
			}
		};
	};
})();
