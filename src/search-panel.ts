import { EditorView, Panel, ViewUpdate } from "@codemirror/view";
import {
	SearchQuery,
	closeSearchPanel,
	findNext,
	findPrevious,
	getSearchQuery,
	replaceAll,
	replaceNext,
	selectMatches,
	setSearchQuery,
} from "@codemirror/search";
import { setIcon } from "obsidian";

/** Icon if this Obsidian build has it, otherwise a short text label. */
function iconOrText(el: HTMLElement, name: string, text: string) {
	setIcon(el, name);
	if (!el.querySelector("svg")) {
		el.setText(text);
		el.addClass("is-text");
	}
}

/** Remembered across openings, so the bar comes back the way you left it. */
let replaceOpen = false;
let lastQuery: SearchQuery | null = null;

/** The query from the last time the find bar was used (restored when the toolbar button reopens it). */
export function getLastSearchQuery(): SearchQuery | null {
	return lastQuery;
}

/** An Obsidian-styled replacement for CodeMirror's default find/replace panel. */
class NotepadSearchPanel implements Panel {
	dom: HTMLElement;
	top = true;
	private query: SearchQuery;
	private searchInput: HTMLInputElement;
	private replaceInput: HTMLInputElement;
	private countEl: HTMLElement;
	private findBox: HTMLElement;
	private replaceRow: HTMLElement;
	private expandBtn: HTMLElement;
	private toggles: { caseSensitive: HTMLElement; regexp: HTMLElement; wholeWord: HTMLElement };
	private countTimer: number | null = null;

	constructor(private view: EditorView) {
		this.query = getSearchQuery(view.state);
		// Ctrl/Cmd+F seeds the search from the selection; keep the replace text you typed last time.
		if (!this.query.replace && lastQuery?.replace) {
			this.query = new SearchQuery({ ...this.queryOptions(this.query), replace: lastQuery.replace });
			window.setTimeout(() => this.view.dispatch({ effects: setSearchQuery.of(this.query) }), 0);
		}

		const dom = (this.dom = createDiv({ cls: "np-search" }));
		dom.addEventListener("keydown", (e) => this.onKey(e));

		// Row 1: find
		const row = dom.createDiv({ cls: "np-search-row" });
		this.expandBtn = row.createDiv({ cls: "np-search-btn np-search-expand", attr: { "aria-label": "Toggle replace" } });
		this.expandBtn.addEventListener("click", () => this.setReplaceOpen(!replaceOpen));

		this.findBox = row.createDiv({ cls: "np-search-box" });
		this.searchInput = this.findBox.createEl("input", {
			type: "text",
			cls: "np-search-input",
			attr: { placeholder: "Find", "aria-label": "Find", "main-field": "true", spellcheck: "false" },
		});
		this.searchInput.value = this.query.search;
		this.searchInput.addEventListener("input", () => this.commit());
		this.countEl = this.findBox.createSpan({ cls: "np-search-count" });

		const toggle = (key: "caseSensitive" | "regexp" | "wholeWord", icon: string, text: string, label: string) => {
			const b = this.findBox.createDiv({ cls: "np-search-toggle", attr: { "aria-label": label, role: "button" } });
			iconOrText(b, icon, text);
			b.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus in the input
			b.addEventListener("click", () => {
				b.toggleClass("is-active", !b.hasClass("is-active"));
				this.commit();
			});
			return b;
		};
		this.toggles = {
			caseSensitive: toggle("caseSensitive", "case-sensitive", "Aa", "Match case"),
			wholeWord: toggle("wholeWord", "whole-word", "ab", "Match whole word"),
			regexp: toggle("regexp", "regex", ".*", "Use regular expression"),
		};

		const button = (parent: HTMLElement, icon: string, fallback: string, label: string, run: () => void, cls = "") => {
			const b = parent.createDiv({ cls: `np-search-btn ${cls}`, attr: { "aria-label": label, role: "button" } });
			iconOrText(b, icon, fallback);
			b.addEventListener("mousedown", (e) => e.preventDefault());
			b.addEventListener("click", run);
			return b;
		};
		button(row, "arrow-up", "↑", "Previous match (Shift+Enter)", () => findPrevious(this.view));
		button(row, "arrow-down", "↓", "Next match (Enter)", () => findNext(this.view));
		button(row, "text-select", "All", "Select all matches (Alt+Enter)", () => selectMatches(this.view), "np-search-all");
		button(row, "x", "×", "Close (Esc)", () => this.close(), "np-search-close");

		// Row 2: replace
		this.replaceRow = dom.createDiv({ cls: "np-search-row np-search-replace" });
		this.replaceRow.createDiv({ cls: "np-search-spacer" });
		const replaceBox = this.replaceRow.createDiv({ cls: "np-search-box" });
		this.replaceInput = replaceBox.createEl("input", {
			type: "text",
			cls: "np-search-input",
			attr: { placeholder: "Replace", "aria-label": "Replace", spellcheck: "false" },
		});
		this.replaceInput.value = this.query.replace;
		this.replaceInput.addEventListener("input", () => this.commit());
		button(this.replaceRow, "replace", "Replace", "Replace (Enter)", () => replaceNext(this.view), "np-search-wide");
		button(this.replaceRow, "replace-all", "All", "Replace all (Ctrl/Cmd+Alt+Enter)", () => replaceAll(this.view), "np-search-wide");

		this.syncToggles();
		this.setReplaceOpen(replaceOpen);
		this.updateCount();
	}

	private queryOptions(q: SearchQuery) {
		return { search: q.search, replace: q.replace, caseSensitive: q.caseSensitive, regexp: q.regexp, wholeWord: q.wholeWord };
	}

	mount() {
		this.searchInput.focus();
		this.searchInput.select();
	}

	update(u: ViewUpdate) {
		let queryChanged = false;
		for (const tr of u.transactions) {
			for (const e of tr.effects) {
				if (e.is(setSearchQuery) && !e.value.eq(this.query)) {
					this.query = e.value;
					this.searchInput.value = e.value.search;
					this.replaceInput.value = e.value.replace;
					this.syncToggles();
					if (activeDocument.activeElement === this.searchInput) this.searchInput.select();
					if (e.value.replace) this.setReplaceOpen(true, false);
					queryChanged = true;
				}
			}
		}
		if (queryChanged || u.docChanged || u.selectionSet) this.scheduleCount();
	}

	destroy() {
		if (this.countTimer) window.clearTimeout(this.countTimer);
		lastQuery = this.query;
	}

	private setReplaceOpen(open: boolean, focus = true) {
		replaceOpen = open;
		this.replaceRow.toggleClass("is-hidden", !open);
		this.expandBtn.empty();
		iconOrText(this.expandBtn, open ? "chevron-down" : "chevron-right", open ? "▾" : "▸");
		this.expandBtn.toggleClass("is-active", open);
		if (open && focus && this.dom.isConnected) this.replaceInput.focus();
	}

	private syncToggles() {
		this.toggles.caseSensitive.toggleClass("is-active", this.query.caseSensitive);
		this.toggles.regexp.toggleClass("is-active", this.query.regexp);
		this.toggles.wholeWord.toggleClass("is-active", this.query.wholeWord);
	}

	private commit() {
		const q = new SearchQuery({
			search: this.searchInput.value,
			replace: this.replaceInput.value,
			caseSensitive: this.toggles.caseSensitive.hasClass("is-active"),
			regexp: this.toggles.regexp.hasClass("is-active"),
			wholeWord: this.toggles.wholeWord.hasClass("is-active"),
		});
		if (q.eq(this.query)) return;
		this.query = q;
		lastQuery = q;
		this.view.dispatch({ effects: setSearchQuery.of(q) });
		this.scheduleCount();
	}

	private scheduleCount() {
		if (this.countTimer) window.clearTimeout(this.countTimer);
		this.countTimer = window.setTimeout(() => {
			this.countTimer = null;
			this.updateCount();
		}, 60);
	}

	private updateCount() {
		const q = this.query;
		this.findBox.toggleClass("is-invalid", !!q.search && !q.valid);
		this.findBox.toggleClass("is-empty", !!q.search && q.valid);
		if (!q.search) {
			this.countEl.setText("");
			return;
		}
		if (!q.valid) {
			this.countEl.setText("Invalid");
			return;
		}
		const sel = this.view.state.selection.main;
		const cursor = q.getCursor(this.view.state);
		let n = 0;
		let current = 0;
		for (let r = cursor.next(); !r.done; r = cursor.next()) {
			n++;
			if (r.value.from === sel.from && r.value.to === sel.to) current = n;
			if (n >= 9999) break;
		}
		this.findBox.toggleClass("is-empty", n === 0);
		const total = n >= 9999 ? "9999+" : String(n);
		this.countEl.setText(n === 0 ? "No results" : current ? `${current} of ${total}` : `${total} found`);
	}

	private close() {
		closeSearchPanel(this.view);
		this.view.focus();
	}

	private onKey(e: KeyboardEvent) {
		const inReplace = e.target === this.replaceInput;
		const mod = e.ctrlKey || e.metaKey;
		if (e.key === "Escape") {
			e.preventDefault();
			e.stopPropagation();
			this.close();
		} else if (e.key === "Enter") {
			e.preventDefault();
			e.stopPropagation();
			if (inReplace) (mod && e.altKey ? replaceAll : replaceNext)(this.view);
			else if (e.altKey) selectMatches(this.view);
			else (e.shiftKey ? findPrevious : findNext)(this.view);
		}
	}
}

export function createSearchPanel(view: EditorView): Panel {
	return new NotepadSearchPanel(view);
}
