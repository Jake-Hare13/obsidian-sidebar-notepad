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
/** Per style, every word or passage highlighted with it (like Notepad++, marks accumulate until cleared). */
export type StyleSlots = StyleToken[][];

/** Longest passage that can be highlighted, and how many per style. */
const MAX_TOKEN_LENGTH = 5000;
const MAX_PER_STYLE = 200;

export const emptySlots = (): StyleSlots => Array.from({ length: STYLE_COUNT }, () => []);

/** Highlight tokens with a style. A token lives in one style at a time: restyling moves it. */
export const addStyleTokens = StateEffect.define<{ slot: number; tokens: StyleToken[] }>();
/** Remove tokens from whichever style holds them. */
export const removeStyleTokens = StateEffect.define<StyleToken[]>();
/** Empty one style. */
export const clearStyleSlot = StateEffect.define<number>();
export const setAllStyleTokens = StateEffect.define<StyleSlots>();

const without = (list: StyleToken[], tokens: StyleToken[]) => list.filter((t) => !tokens.some((x) => sameToken(t, x)));

export const styleTokensField = StateField.define<StyleSlots>({
	create: emptySlots,
	update(slots, tr) {
		for (const e of tr.effects) {
			if (e.is(setAllStyleTokens)) slots = normalize(e.value);
			else if (e.is(addStyleTokens)) {
				const { slot, tokens } = e.value;
				slots = slots.map((list, i) => (i === slot ? [...without(list, tokens), ...tokens].slice(-MAX_PER_STYLE) : without(list, tokens)));
			} else if (e.is(removeStyleTokens)) slots = slots.map((list) => without(list, e.value));
			else if (e.is(clearStyleSlot)) slots = slots.map((list, i) => (i === e.value ? [] : list));
		}
		return slots;
	},
});

/** Saved tab data: per style a list of tokens, or (before 1.4.7) a single token or null. */
function normalize(v: unknown): StyleSlots {
	const out = emptySlots();
	if (!Array.isArray(v)) return out;
	(v as unknown[]).slice(0, STYLE_COUNT).forEach((entry, i) => {
		const list = Array.isArray(entry) ? (entry as unknown[]) : [entry];
		for (const t of list)
			if (isStoredToken(t) && out[i].length < MAX_PER_STYLE && !out[i].some((x) => sameToken(x, t as StyleToken)))
				out[i].push({ text: t.text, caseSensitive: !!t.caseSensitive, wholeWord: !!t.wholeWord });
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
			if (!slots.some((l) => l.length)) return Decoration.none;
			const doc = view.state.doc;
			// Multi-line passages can start above or end below what's on screen: widen by their line count.
			let span = 0;
			for (const list of slots) for (const t of list) span = Math.max(span, t.text.split("\n").length - 1);
			const ranges = [];
			for (const { from, to } of view.visibleRanges) {
				const a = doc.line(Math.max(1, doc.lineAt(from).number - span)).from;
				const b = doc.line(Math.min(doc.lines, doc.lineAt(to).number + span)).to;
				const text = view.state.sliceDoc(a, b);
				for (let i = 0; i < slots.length; i++)
					for (const t of slots[i]) for (const r of findOccurrences(text, t, a)) ranges.push(marks[i].range(r.from, r.to));
			}
			return Decoration.set(ranges, true);
		}
	},
	{ decorations: (v) => v.decorations }
);

export function styleTokensExtension(initial?: unknown) {
	return [styleTokensField.init(() => normalize(initial)), stylePlugin];
}

function tokenForRange(state: EditorState, from: number, to: number): StyleToken | null {
	if (from === to) {
		const w = state.wordAt(from);
		return w ? { text: state.sliceDoc(w.from, w.to), caseSensitive: false, wholeWord: true } : null;
	}
	const text = state.sliceDoc(from, to);
	if (!text.trim() || text.length > MAX_TOKEN_LENGTH) return null;
	const word = state.wordAt(from);
	return { text, caseSensitive: false, wholeWord: !!word && word.from === from && word.to === to };
}

/** The token for the main selection: the selected text (any number of lines), or the word at the cursor. */
export function tokenAtCursor(state: EditorState): StyleToken | null {
	const sel = state.selection.main;
	return tokenForRange(state, sel.from, sel.to);
}

/** One token per selection range (multiple cursors highlight several things at once). */
export function tokensAtSelection(state: EditorState): StyleToken[] {
	const out: StyleToken[] = [];
	for (const r of state.selection.ranges) {
		const t = tokenForRange(state, r.from, r.to);
		if (t && !out.some((x) => sameToken(x, t))) out.push(t);
	}
	return out;
}

export function styleToken(view: EditorView, slot: number): boolean {
	const tokens = tokensAtSelection(view.state);
	if (!tokens.length) return false;
	view.dispatch({ effects: addStyleTokens.of({ slot, tokens }) });
	return true;
}

/**
 * Clear highlights: everything with `all`; otherwise the selected/at-cursor tokens if styled, else whatever
 * highlighted passage the cursor sits in.
 */
export function clearStyle(view: EditorView, all = false): boolean {
	const state = view.state;
	const slots = state.field(styleTokensField);
	if (all) {
		view.dispatch({ effects: setAllStyleTokens.of(emptySlots()) });
		return true;
	}
	const styled = slots.flat();
	let hits = tokensAtSelection(state).filter((t) => styled.some((x) => sameToken(x, t)));
	if (!hits.length) {
		const head = state.selection.main.head;
		const doc = state.doc.toString();
		hits = styled.filter((t) => findOccurrences(doc, t).some((r) => r.from <= head && head <= r.to));
	}
	if (!hits.length) return false;
	view.dispatch({ effects: removeStyleTokens.of(hits) });
	return true;
}

/** Empty one style (all its highlights). */
export function clearSlot(view: EditorView, slot: number): boolean {
	if (!view.state.field(styleTokensField)[slot]?.length) return false;
	view.dispatch({ effects: clearStyleSlot.of(slot) });
	return true;
}

/** Move to the next/previous occurrence of any styled token (or only `slot`). */
export function jumpToStyled(view: EditorView, dir: 1 | -1, slot?: number): boolean {
	const slots = view.state.field(styleTokensField);
	const doc = view.state.doc.toString();
	const all: { from: number; to: number }[] = [];
	slots.forEach((list, i) => {
		if (slot === undefined || slot === i) for (const t of list) all.push(...findOccurrences(doc, t));
	});
	if (!all.length) return false;
	all.sort((a, b) => a.from - b.from);
	const sel = view.state.selection.main;
	const target = dir > 0 ? all.find((r) => r.from > sel.from) ?? all[0] : [...all].reverse().find((r) => r.from < sel.from) ?? all[all.length - 1];
	view.dispatch({ selection: EditorSelection.range(target.from, target.to), scrollIntoView: true });
	return true;
}

/** Occurrence counts per style, for menus. */
export function styleCounts(state: EditorState): number[] {
	const doc = state.doc.toString();
	return state.field(styleTokensField).map((list) => list.reduce((n, t) => n + findOccurrences(doc, t).length, 0));
}
