import { setIcon } from "obsidian";
import type NotepadSidebarPlugin from "./main";
import type { NotepadView } from "./view";

/** Notepad++ "Find All in All Opened Documents": search every tab, results grouped by tab. */

export interface FindQuery {
	text: string;
	caseSensitive: boolean;
	wholeWord: boolean;
	regexp: boolean;
}

export interface FindHit {
	tabId: string;
	line: number;
	from: number;
	to: number;
	lineText: string;
	col: number;
}

export function buildRegExp(q: FindQuery): RegExp | null {
	if (!q.text) return null;
	let src = q.regexp ? q.text : q.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	if (q.wholeWord) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
	try {
		return new RegExp(src, q.caseSensitive ? "gu" : "giu");
	} catch {
		return null;
	}
}

export function findInText(tabId: string, content: string, re: RegExp, limit: number): FindHit[] {
	const hits: FindHit[] = [];
	const lines = content.split("\n");
	let offset = 0;
	for (let i = 0; i < lines.length && hits.length < limit; i++) {
		const text = lines[i];
		re.lastIndex = 0;
		let m: RegExpExecArray | null;
		while ((m = re.exec(text)) && hits.length < limit) {
			if (!m[0].length) {
				re.lastIndex++;
				continue;
			}
			hits.push({ tabId, line: i + 1, from: offset + m.index, to: offset + m.index + m[0].length, lineText: text, col: m.index });
		}
		offset += text.length + 1;
	}
	return hits;
}

export class FindAllPanel {
	el: HTMLElement;
	isOpen = false;
	private input: HTMLInputElement;
	private toggles: Record<"caseSensitive" | "wholeWord" | "regexp", HTMLElement>;
	private summaryEl: HTMLElement;
	private listEl: HTMLElement;
	private timer: number | null = null;

	constructor(private view: NotepadView, private plugin: NotepadSidebarPlugin, parent: HTMLElement) {
		this.el = parent.createDiv({ cls: "np-files np-findall" });
		const head = this.el.createDiv({ cls: "np-files-head" });
		const title = head.createDiv({ cls: "np-files-title" });
		setIcon(title.createSpan({ cls: "np-files-title-icon" }), "files");
		title.createSpan({ text: "Find in all tabs" });
		const close = head.createDiv({ cls: "clickable-icon", attr: { "aria-label": "Close (Esc)" } });
		setIcon(close, "x");
		close.addEventListener("click", () => this.close());

		const controls = this.el.createDiv({ cls: "np-files-controls" });
		const box = controls.createDiv({ cls: "np-findall-box" });
		this.input = box.createEl("input", { type: "text", attr: { placeholder: "Search every open tab", spellcheck: "false" } });
		this.input.addEventListener("input", () => this.schedule());
		this.input.addEventListener("keydown", (e) => {
			if (e.key === "Escape") {
				e.preventDefault();
				this.close();
			} else if (e.key === "Enter") {
				e.preventDefault();
				(this.listEl.querySelector(".np-findall-hit") as HTMLElement | null)?.click();
			}
		});
		const toggle = (icon: string, label: string) => {
			const b = box.createDiv({ cls: "np-search-toggle", attr: { "aria-label": label, role: "button" } });
			setIcon(b, icon);
			b.addEventListener("click", () => {
				b.toggleClass("is-active", !b.hasClass("is-active"));
				this.run();
			});
			return b;
		};
		this.toggles = {
			caseSensitive: toggle("case-sensitive", "Match case"),
			wholeWord: toggle("whole-word", "Match whole word"),
			regexp: toggle("regex", "Use regular expression"),
		};

		this.summaryEl = this.el.createDiv({ cls: "np-files-summary" });
		this.listEl = this.el.createDiv({ cls: "np-files-list np-findall-list" });
	}

	open(seed?: Partial<FindQuery>) {
		this.isOpen = true;
		this.el.addClass("is-open");
		if (seed?.text) this.input.value = seed.text;
		if (seed) for (const k of ["caseSensitive", "wholeWord", "regexp"] as const) if (seed[k] !== undefined) this.toggles[k].toggleClass("is-active", !!seed[k]);
		this.run();
		window.setTimeout(() => {
			this.input.focus();
			this.input.select();
		}, 0);
	}

	close() {
		this.isOpen = false;
		this.el.removeClass("is-open");
		this.view.onOverlayClosed();
	}

	private schedule() {
		if (this.timer) window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => this.run(), 120);
	}

	query(): FindQuery {
		return {
			text: this.input.value,
			caseSensitive: this.toggles.caseSensitive.hasClass("is-active"),
			wholeWord: this.toggles.wholeWord.hasClass("is-active"),
			regexp: this.toggles.regexp.hasClass("is-active"),
		};
	}

	run() {
		if (!this.isOpen) return;
		this.view.flush();
		const q = this.query();
		this.listEl.empty();
		if (!q.text) {
			this.summaryEl.setText("Type to search every open tab.");
			return;
		}
		const re = buildRegExp(q);
		if (!re) {
			this.summaryEl.setText("Invalid regular expression");
			return;
		}
		const LIMIT = 2000;
		let total = 0;
		let tabsWithHits = 0;
		for (const tab of this.plugin.session.tabs) {
			const hits = findInText(tab.id, tab.content, re, LIMIT - total);
			if (!hits.length) continue;
			total += hits.length;
			tabsWithHits++;
			const group = this.listEl.createDiv({ cls: "np-findall-group" });
			const gh = group.createDiv({ cls: "np-findall-group-head" });
			gh.createSpan({ cls: "np-findall-tab", text: tab.title });
			gh.createSpan({ cls: "np-findall-count", text: String(hits.length) });
			for (const h of hits) {
				const row = group.createDiv({ cls: "np-findall-hit" });
				row.createSpan({ cls: "np-findall-ln", text: String(h.line) });
				const snip = row.createSpan({ cls: "np-findall-snip" });
				const start = Math.max(0, h.col - 30);
				const end = h.col + (h.to - h.from);
				snip.appendText((start > 0 ? "…" : "") + h.lineText.slice(start, h.col).replace(/^\s+/, ""));
				snip.createEl("mark", { text: h.lineText.slice(h.col, end) });
				snip.appendText(h.lineText.slice(end, end + 80));
				row.addEventListener("click", () => this.view.revealRange(h.tabId, h.from, h.to));
			}
			if (total >= LIMIT) break;
		}
		this.summaryEl.setText(
			total
				? `${total >= LIMIT ? `${LIMIT}+` : total} match${total === 1 ? "" : "es"} in ${tabsWithHits} tab${tabsWithHits === 1 ? "" : "s"}`
				: "No matches in any open tab"
		);
	}
}
