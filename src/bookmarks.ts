import { EditorSelection, EditorState, RangeSet, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, gutter } from "@codemirror/view";

/** Notepad++-style line bookmarks: Ctrl+F2 toggles, F2 / Shift+F2 jump. Stored as line starts. */

class BookmarkMarker extends GutterMarker {
	toDOM() {
		const el = document.createElement("div");
		el.className = "np-bookmark";
		return el;
	}
}
const marker = new BookmarkMarker();
const lineDeco = Decoration.line({ class: "np-bookmarked-line" });

const toggleBookmark = StateEffect.define<number>({ map: (pos, mapping) => mapping.mapPos(pos) });
const setBookmarks = StateEffect.define<number[]>();

export const bookmarkField = StateField.define<RangeSet<GutterMarker>>({
	create: () => RangeSet.empty,
	update(set, tr) {
		set = set.map(tr.changes);
		for (const e of tr.effects) {
			if (e.is(setBookmarks)) set = RangeSet.of(e.value.map((p) => marker.range(p)), true);
			if (e.is(toggleBookmark)) {
				const pos = tr.state.doc.lineAt(e.value).from;
				let has = false;
				set.between(pos, pos, (from) => {
					if (from === pos) has = true;
				});
				set = has ? set.update({ filter: (from) => from !== pos }) : set.update({ add: [marker.range(pos)], sort: true });
			}
		}
		return set;
	},
	provide: (f) =>
		EditorView.decorations.compute([f], (state) => {
			const ranges: ReturnType<typeof lineDeco.range>[] = [];
			const seen = new Set<number>();
			state.field(f).between(0, state.doc.length, (from) => {
				const line = state.doc.lineAt(from).from;
				if (!seen.has(line)) {
					seen.add(line);
					ranges.push(lineDeco.range(line));
				}
			});
			return Decoration.set(ranges, true);
		}),
});

/** Bookmarked line numbers (1-based, sorted, unique). */
export function bookmarkedLines(state: EditorState): number[] {
	const lines = new Set<number>();
	state.field(bookmarkField, false)?.between(0, state.doc.length, (from) => {
		lines.add(state.doc.lineAt(from).number);
	});
	return [...lines].sort((a, b) => a - b);
}

export function bookmarksExtension(initialLines?: number[]) {
	return [
		bookmarkField.init((state) => {
			const lines = (initialLines ?? []).filter((n) => Number.isInteger(n) && n >= 1 && n <= state.doc.lines);
			return RangeSet.of(lines.map((n) => marker.range(state.doc.line(n).from)), true);
		}),
		gutter({
			class: "np-bookmark-gutter",
			markers: (v) => v.state.field(bookmarkField),
			initialSpacer: () => marker,
			domEventHandlers: {
				mousedown(view, line) {
					view.dispatch({ effects: toggleBookmark.of(line.from) });
					return true;
				},
			},
		}),
	];
}

export function toggleBookmarks(view: EditorView): boolean {
	const lines = new Set<number>();
	for (const r of view.state.selection.ranges) {
		const a = view.state.doc.lineAt(r.from).number;
		const b = view.state.doc.lineAt(r.to).number;
		for (let n = a; n <= b; n++) lines.add(view.state.doc.line(n).from);
	}
	view.dispatch({ effects: [...lines].map((p) => toggleBookmark.of(p)) });
	return true;
}

export function jumpToBookmark(view: EditorView, dir: 1 | -1): boolean {
	const lines = bookmarkedLines(view.state);
	if (!lines.length) return false;
	const cur = view.state.doc.lineAt(view.state.selection.main.head).number;
	const target = dir > 0 ? lines.find((n) => n > cur) ?? lines[0] : [...lines].reverse().find((n) => n < cur) ?? lines[lines.length - 1];
	const pos = view.state.doc.line(target).from;
	view.dispatch({ selection: EditorSelection.cursor(pos), effects: EditorView.scrollIntoView(pos, { y: "center" }) });
	return true;
}

export function clearBookmarks(view: EditorView): boolean {
	view.dispatch({ effects: setBookmarks.of([]) });
	return true;
}

/** Bookmark every line containing a match of `re`. Returns how many lines were added. */
export function bookmarkMatchingLines(view: EditorView, re: RegExp): number {
	const { doc } = view.state;
	const have = new Set(bookmarkedLines(view.state));
	const add: number[] = [];
	for (let n = 1; n <= doc.lines; n++) {
		re.lastIndex = 0;
		if (!have.has(n) && re.test(doc.line(n).text)) add.push(doc.line(n).from);
	}
	if (add.length) view.dispatch({ effects: add.map((p) => toggleBookmark.of(p)) });
	return add.length;
}

/** Copy, delete, or keep only bookmarked lines. */
export function bookmarkedText(state: EditorState): string {
	return bookmarkedLines(state)
		.map((n) => state.doc.line(n).text)
		.join("\n");
}

export function deleteLines(view: EditorView, which: "bookmarked" | "unbookmarked"): number {
	const { doc } = view.state;
	const marked = new Set(bookmarkedLines(view.state));
	const keep: string[] = [];
	let removed = 0;
	for (let n = 1; n <= doc.lines; n++) {
		const isMarked = marked.has(n);
		if ((which === "bookmarked") === isMarked) removed++;
		else keep.push(doc.line(n).text);
	}
	if (!removed) return 0;
	view.dispatch({
		changes: { from: 0, to: doc.length, insert: keep.join("\n") },
		effects: setBookmarks.of([]),
		userEvent: "input.tools",
	});
	if (which === "unbookmarked") {
		// Everything left was bookmarked: mark it again.
		const lines = [];
		for (let n = 1; n <= view.state.doc.lines; n++) lines.push(view.state.doc.line(n).from);
		view.dispatch({ effects: setBookmarks.of(lines) });
	}
	return removed;
}
