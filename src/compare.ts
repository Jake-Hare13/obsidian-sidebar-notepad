import { EditorSelection, Range, StateEffect, StateField, Text } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView } from "@codemirror/view";
import { Chunk } from "@codemirror/merge";

/**
 * Compare two tabs (Notepad++ Compare plugin style). Each pane's editor gets decorations for its side
 * of the diff: removed lines (left/top), added lines (right/bottom), changed lines on both, plus the
 * exact characters that differ.
 */

export type Side = "a" | "b";

export const setDiff = StateEffect.define<{ side: Side; chunks: readonly Chunk[] } | null>();

export const diffField = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(deco, tr) {
		deco = deco.map(tr.changes);
		for (const e of tr.effects) if (e.is(setDiff)) deco = e.value ? buildDecorations(tr.state.doc, e.value.side, e.value.chunks) : Decoration.none;
		return deco;
	},
	provide: (f) => EditorView.decorations.from(f),
});

const lineCls = {
	a: { only: Decoration.line({ class: "np-diff-line np-diff-removed" }), both: Decoration.line({ class: "np-diff-line np-diff-changed" }) },
	b: { only: Decoration.line({ class: "np-diff-line np-diff-added" }), both: Decoration.line({ class: "np-diff-line np-diff-changed" }) },
};
const charCls = { a: Decoration.mark({ class: "np-diff-char-removed" }), b: Decoration.mark({ class: "np-diff-char-added" }) };
const gapCls = Decoration.line({ class: "np-diff-gap" });
const gapAfter = Decoration.line({ class: "np-diff-gap-after" });

/** Chunks can start on the newline before the changed lines; step past it so that line isn't marked. */
function firstChangedPos(doc: Text, from: number, to: number): number {
	return from < to && from < doc.length && doc.sliceString(from, from + 1) === "\n" ? from + 1 : from;
}

function buildDecorations(doc: Text, side: Side, chunks: readonly Chunk[]): DecorationSet {
	const out: Range<Decoration>[] = [];
	const lineMarks = new Map<number, Decoration>();
	const mark = (lineFrom: number, deco: Decoration) => {
		// "changed" wins over "added"/"removed" when a line has both kinds of change.
		const cur = lineMarks.get(lineFrom);
		if (!cur || deco === lineCls[side].both) lineMarks.set(lineFrom, deco);
	};
	for (const c of chunks) {
		const base = side === "a" ? c.fromA : c.fromB;
		for (const ch of c.changes) {
			const from = Math.min(base + (side === "a" ? ch.fromA : ch.fromB), doc.length);
			const to = Math.min(base + (side === "a" ? ch.toA : ch.toB), doc.length);
			const otherEmpty = side === "a" ? ch.fromB === ch.toB : ch.fromA === ch.toA;
			if (from >= to) {
				// Text exists only on the other side: show where it would go.
				const line = doc.lineAt(from);
				out.push((from === line.to && from !== line.from ? gapAfter : gapCls).range(line.from));
				continue;
			}
			// A pure insertion/deletion of whole lines is "added"/"removed"; anything else is "changed".
			const wholeLines = otherEmpty && (from === doc.lineAt(from).from || doc.sliceString(from, from + 1) === "\n");
			const deco = wholeLines ? lineCls[side].only : lineCls[side].both;
			for (let pos = firstChangedPos(doc, from, to); pos < to; ) {
				const line = doc.lineAt(pos);
				mark(line.from, deco);
				pos = line.to + 1;
			}
			if (!wholeLines) out.push(charCls[side].range(from, to));
		}
	}
	for (const [pos, deco] of lineMarks) out.push(deco.range(pos));
	return Decoration.set(out, true);
}

export function computeChunks(a: Text, b: Text): readonly Chunk[] {
	return Chunk.build(a, b, { scanLimit: 5000, timeout: 1500 });
}

/** Start positions of each difference on one side, for next/previous navigation. */
export function chunkStarts(chunks: readonly Chunk[], side: Side, doc: Text): number[] {
	return chunks.map((c) => {
		const base = side === "a" ? c.fromA : c.fromB;
		const ch = c.changes[0];
		const from = Math.min(base + (ch ? (side === "a" ? ch.fromA : ch.fromB) : 0), doc.length);
		const to = Math.min(base + (ch ? (side === "a" ? ch.toA : ch.toB) : 0), doc.length);
		return doc.lineAt(firstChangedPos(doc, from, to)).from;
	});
}

export function jumpToChunk(view: EditorView, starts: number[], dir: 1 | -1): number | null {
	if (!starts.length) return null;
	const cur = view.state.doc.lineAt(view.state.selection.main.head).from;
	const idx = dir > 0 ? starts.findIndex((p) => p > cur) : (() => {
		for (let i = starts.length - 1; i >= 0; i--) if (starts[i] < cur) return i;
		return -1;
	})();
	const i = idx >= 0 ? idx : dir > 0 ? 0 : starts.length - 1;
	view.dispatch({ selection: EditorSelection.cursor(starts[i]), effects: EditorView.scrollIntoView(starts[i], { y: "center" }) });
	return i;
}

export { Chunk };
