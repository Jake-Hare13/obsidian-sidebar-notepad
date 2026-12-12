import { EditorSelection, EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";

/**
 * Notepad++-style "Style All Occurrences of Token": up to five tokens, each highlighted everywhere
 * in its own colour. Stored per editor state (so per tab) and persisted with the tab.
 */

export const STYLE_COUNT = 5;

export interface StyleToken {
	text: string;
	caseSensitive: boolean;
	wholeWord: boolean;
}
export type StyleSlots = (StyleToken | null)[];

export const emptySlots = (): StyleSlots => Array.from({ length: STYLE_COUNT }, () => null);

export const setStyleToken = StateEffect.define<{ slot: number; token: StyleToken | null }>();
export const setAllStyleTokens = StateEffect.define<StyleSlots>();

export const styleTokensField = StateField.define<StyleSlots>({
	create: emptySlots,
	update(slots, tr) {
		for (const e of tr.effects) {
			if (e.is(setAllStyleTokens)) slots = normalize(e.value);
			if (e.is(setStyleToken)) {
				const next = slots.slice();
				const { slot, token } = e.value;
				// A token lives in one style at a time: restyling moves it.
				if (token) for (let i = 0; i < next.length; i++) if (next[i] && sameToken(next[i]!, token)) next[i] = null;
				next[slot] = token;
				slots = next;
			}
		}
		return slots;
	},
});

function normalize(v: unknown): StyleSlots {
	const out = emptySlots();
	if (Array.isArray(v))
		(v as unknown[]).slice(0, STYLE_COUNT).forEach((t, i) => {
			if (isStoredToken(t)) out[i] = { text: t.text, caseSensitive: !!t.caseSensitive, wholeWord: !!t.wholeWord };
		});
	return out;
}

/** Saved tab data is untrusted JSON: accept only well-formed tokens. */
function isStoredToken(t: unknown): t is { text: string; caseSensitive?: unknown; wholeWord?: unknown } {
	return typeof t === "object" && t !== null && typeof (t as { text?: unknown }).text === "string" && (t as { text: string }).text !== "";
}

function sameToken(a: StyleToken, b: StyleToken) {
	return a.caseSensitive || b.caseSensitive ? a.text === b.text : a.text.toLowerCase() === b.text.toLowerCase();
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function tokenRegExp(t: StyleToken): RegExp {
	let src = escape(t.text);
	if (t.wholeWord) {
		if (/^[\p{L}\p{N}_]/u.test(t.text)) src = `(?<![\\p{L}\\p{N}_])${src}`;
		if (/[\p{L}\p{N}_]$/u.test(t.text)) src = `${src}(?![\\p{L}\\p{N}_])`;
	}
	return new RegExp(src, t.caseSensitive ? "gu" : "giu");
}

/** All occurrences of a slot's token in a piece of text. */
export function findOccurrences(text: string, t: StyleToken, offset = 0): { from: number; to: number }[] {
	const re = tokenRegExp(t);
	const out: { from: number; to: number }[] = [];
	let m: RegExpExecArray | null;
	while ((m = re.exec(text))) {
		if (!m[0].length) {
			re.lastIndex++;
			continue;
		}
		out.push({ from: offset + m.index, to: offset + m.index + m[0].length });
		if (out.length > 20000) break;
	}
	return out;
}

const marks = Array.from({ length: STYLE_COUNT }, (_, i) => Decoration.mark({ class: `np-style np-style-${i + 1}` }));

const stylePlugin = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;
		constructor(view: EditorView) {
			this.decorations = this.build(view);
		}
		update(u: ViewUpdate) {
			if (u.docChanged || u.viewportChanged || u.startState.field(styleTokensField) !== u.state.field(styleTokensField))
				this.decorations = this.build(u.view);
		}
		build(view: EditorView): DecorationSet {
			const slots = view.state.field(styleTokensField);
			if (!slots.some(Boolean)) return Decoration.none;
			const ranges = [];
			for (const { from, to } of view.visibleRanges) {
				// Widen to whole lines so tokens spanning the edge of the viewport still match.
				const a = view.state.doc.lineAt(from).from;
				const b = view.state.doc.lineAt(to).to;
				const text = view.state.sliceDoc(a, b);
				for (let i = 0; i < slots.length; i++) {
					const t = slots[i];
					if (t) for (const r of findOccurrences(text, t, a)) ranges.push(marks[i].range(r.from, r.to));
				}
			}
			return Decoration.set(ranges, true);
		}
	},
	{ decorations: (v) => v.decorations }
);

export function styleTokensExtension(initial?: unknown) {
	return [styleTokensField.init(() => normalize(initial)), stylePlugin];
}

/** The token a style command should use: the selection (single line), or the word at the cursor. */
export function tokenAtCursor(state: EditorState): StyleToken | null {
	const sel = state.selection.main;
	if (!sel.empty) {
		const text = state.sliceDoc(sel.from, sel.to);
		if (!text.trim() || text.includes("\n") || text.length > 500) return null;
		const word = state.wordAt(sel.from);
		const isWord = !!word && word.from === sel.from && word.to === sel.to;
		return { text, caseSensitive: false, wholeWord: isWord };
	}
	const w = state.wordAt(sel.head);
	return w ? { text: state.sliceDoc(w.from, w.to), caseSensitive: false, wholeWord: true } : null;
}

export function styleToken(view: EditorView, slot: number): boolean {
	const token = tokenAtCursor(view.state);
	if (!token) return false;
	view.dispatch({ effects: setStyleToken.of({ slot, token }) });
	return true;
}

/** Clear the style of the token under the cursor (or all styles with `all`). */
export function clearStyle(view: EditorView, all = false): boolean {
	const slots = view.state.field(styleTokensField);
	if (all) {
		view.dispatch({ effects: setAllStyleTokens.of(emptySlots()) });
		return true;
	}
	const token = tokenAtCursor(view.state);
	const i = token ? slots.findIndex((t) => t && sameToken(t, token)) : -1;
	if (i < 0) return false;
	view.dispatch({ effects: setStyleToken.of({ slot: i, token: null }) });
	return true;
}

/** Move to the next/previous occurrence of any styled token (or only `slot`). */
export function jumpToStyled(view: EditorView, dir: 1 | -1, slot?: number): boolean {
	const slots = view.state.field(styleTokensField);
	const doc = view.state.doc.toString();
	const all: { from: number; to: number }[] = [];
	slots.forEach((t, i) => {
		if (t && (slot === undefined || slot === i)) all.push(...findOccurrences(doc, t));
	});
	if (!all.length) return false;
	all.sort((a, b) => a.from - b.from);
	const sel = view.state.selection.main;
	const target = dir > 0 ? all.find((r) => r.from > sel.from) ?? all[0] : [...all].reverse().find((r) => r.from < sel.from) ?? all[all.length - 1];
	view.dispatch({ selection: EditorSelection.range(target.from, target.to), scrollIntoView: true });
	return true;
}

/** Occurrence counts per slot, for menus. */
export function styleCounts(state: EditorState): number[] {
	const doc = state.doc.toString();
	return state.field(styleTokensField).map((t) => (t ? findOccurrences(doc, t).length : 0));
}
