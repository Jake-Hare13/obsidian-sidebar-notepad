import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

// ───────────────────────────── pure text transforms ─────────────────────────────

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export const LINE_OPS = {
	sortAsc: (ls: string[]) => [...ls].sort((a, b) => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0)),
	sortDesc: (ls: string[]) => LINE_OPS.sortAsc(ls).reverse(),
	sortByLength: (ls: string[]) => [...ls].sort((a, b) => a.length - b.length),
	reverse: (ls: string[]) => [...ls].reverse(),
	removeDuplicates: (ls: string[]) => {
		const seen = new Set<string>();
		return ls.filter((l) => (seen.has(l) ? false : (seen.add(l), true)));
	},
	removeEmpty: (ls: string[]) => ls.filter((l) => l.trim() !== ""),
	trimTrailing: (ls: string[]) => ls.map((l) => l.replace(/[ \t]+$/, "")),
	trimLeading: (ls: string[]) => ls.map((l) => l.replace(/^[ \t]+/, "")),
	join: (ls: string[]) => [ls.map((l, i) => (i ? l.trim() : l.replace(/\s+$/, ""))).filter((l, i) => i === 0 || l).join(" ")],
};
export type LineOp = keyof typeof LINE_OPS;

export const CASE_OPS = {
	upper: (s: string) => s.toUpperCase(),
	lower: (s: string) => s.toLowerCase(),
	title: (s: string) => s.toLowerCase().replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_m: string, p: string, c: string) => p + c.toUpperCase()),
	sentence: (s: string) => s.toLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_m: string, p: string, c: string) => p + c.toUpperCase()),
	invert: (s: string) => [...s].map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join(""),
};
export type CaseOp = keyof typeof CASE_OPS;

/** Convert leading indentation between tabs and spaces. */
export function convertIndent(text: string, to: "spaces" | "tabs", tabSize: number): string {
	return text
		.split("\n")
		.map((line) => {
			const m = /^[ \t]+/.exec(line);
			if (!m) return line;
			let width = 0;
			for (const ch of m[0]) width = ch === "\t" ? width + tabSize - (width % tabSize) : width + 1;
			const indent = to === "spaces" ? " ".repeat(width) : "\t".repeat(Math.floor(width / tabSize)) + " ".repeat(width % tabSize);
			return indent + line.slice(m[0].length);
		})
		.join("\n");
}

// ── formatters

export function formatJson(text: string, indent: string): string {
	return JSON.stringify(parseJson(text), null, indent);
}
export function minifyJson(text: string): string {
	return JSON.stringify(parseJson(text));
}
function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		// Engines differ in whether they report a position, so find it ourselves.
		const p = jsonErrorOffset(text);
		const before = text.slice(0, p);
		const line = before.split("\n").length;
		const col = p - before.lastIndexOf("\n");
		throw new Error(`Invalid JSON at line ${line}, column ${col}`);
	}
}

/** Thrown inside the scanner to stop at the first error. */
class JsonStop extends Error {
	constructor(readonly pos: number) {
		super("JSON syntax error");
	}
}

/** Offset of the first JSON syntax error (a tiny validating scanner). */
export function jsonErrorOffset(t: string): number {
	let i = 0;
	const ws = () => {
		while (i < t.length && " \t\n\r".includes(t[i])) i++;
	};
	const fail = (): never => {
		throw new JsonStop(i);
	};
	const value = (): void => {
		ws();
		const c = t[i];
		if (c === "{") {
			i++;
			ws();
			if (t[i] === "}") return void i++;
			for (;;) {
				ws();
				if (t[i] !== '"') fail();
				str();
				ws();
				if (t[i] !== ":") fail();
				i++;
				value();
				ws();
				if (t[i] === ",") i++;
				else if (t[i] === "}") return void i++;
				else fail();
			}
		} else if (c === "[") {
			i++;
			ws();
			if (t[i] === "]") return void i++;
			for (;;) {
				value();
				ws();
				if (t[i] === ",") i++;
				else if (t[i] === "]") return void i++;
				else fail();
			}
		} else if (c === '"') str();
		else if (/[-0-9]/.test(c ?? "")) {
			const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(t.slice(i));
			if (!m) fail();
			i += m![0].length;
		} else {
			for (const w of ["true", "false", "null"]) if (t.startsWith(w, i)) return void (i += w.length);
			fail();
		}
	};
	const str = () => {
		i++;
		while (i < t.length && t[i] !== '"') {
			if (t[i] === "\\") i++;
			else if (t[i] === "\n") fail();
			i++;
		}
		if (t[i] !== '"') fail();
		i++;
	};
	try {
		value();
		ws();
		if (i < t.length) fail();
	} catch (e) {
		return e instanceof JsonStop ? Math.min(e.pos, t.length) : 0;
	}
	return 0;
}

const VOID_HTML = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

export function formatXml(text: string, indent: string, html = false): string {
	validateXml(text, html);
	const tokens = text
		.replace(/>\s+</g, "><")
		.trim()
		.split(/(<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<[^>]+>)/)
		.filter((t) => t.trim() !== "");
	const out: string[] = [];
	let level = 0;
	const pad = () => indent.repeat(Math.max(0, level));
	const isOpen = (t: string) => t.startsWith("<") && !t.startsWith("</") && !t.startsWith("<?") && !t.startsWith("<!") && !t.endsWith("/>") && !(html && VOID_HTML.has(tagName(t)));
	for (let i = 0; i < tokens.length; i++) {
		const t = tokens[i];
		if (t.startsWith("</")) {
			level--;
			out.push(pad() + t);
		} else if (isOpen(t)) {
			const next = tokens[i + 1];
			const after = tokens[i + 2];
			if (next !== undefined && !next.startsWith("<") && after?.startsWith("</")) {
				out.push(pad() + t + next.trim() + after); // <a>text</a> stays on one line
				i += 2;
			} else if (next?.startsWith("</")) {
				out.push(pad() + t + next); // <a></a>
				i += 1;
			} else {
				out.push(pad() + t);
				level++;
			}
		} else out.push(pad() + t.trim());
	}
	return out.join("\n");
}
export function minifyXml(text: string, html = false): string {
	validateXml(text, html);
	return text.replace(/>\s+</g, "><").replace(/\n\s*/g, " ").trim();
}
function tagName(t: string) {
	return (/^<\/?([\w:-]+)/.exec(t)?.[1] ?? "").toLowerCase();
}
function validateXml(text: string, html: boolean) {
	if (html || typeof DOMParser === "undefined") return;
	const doc = new DOMParser().parseFromString(text, "application/xml");
	const err = doc.querySelector("parsererror");
	if (err) throw new Error(`Invalid XML: ${(err.textContent ?? "").split("\n")[0].replace(/^This page contains the following errors:/, "").trim()}`);
}

// ── encoders

export function base64Encode(text: string): string {
	const bytes = new TextEncoder().encode(text);
	let bin = "";
	for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(bin);
}
export function base64Decode(text: string): string {
	const clean = text.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
	let bin: string;
	try {
		bin = atob(clean + "=".repeat((4 - (clean.length % 4)) % 4));
	} catch {
		throw new Error("That isn't valid Base64");
	}
	return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
export function urlEncode(text: string): string {
	return encodeURIComponent(text);
}
export function urlDecode(text: string): string {
	try {
		return decodeURIComponent(text.replace(/\+/g, " "));
	} catch {
		throw new Error("That isn't valid URL encoding");
	}
}

// ───────────────────────────── editor commands ─────────────────────────────

/** The whole lines covered by the main selection, or the whole document when nothing is selected. */
function lineRange(view: EditorView) {
	const { state } = view;
	const sel = state.selection.main;
	if (sel.empty) return { from: 0, to: state.doc.length, whole: true };
	const first = state.doc.lineAt(sel.from);
	let last = state.doc.lineAt(sel.to);
	if (sel.to === last.from && last.number > first.number) last = state.doc.line(last.number - 1);
	return { from: first.from, to: last.to, whole: false };
}

/** Replace text and report whether anything changed. */
function replace(view: EditorView, from: number, to: number, insert: string, select: boolean): boolean {
	if (view.state.sliceDoc(from, to) === insert) return false;
	view.dispatch({
		changes: { from, to, insert },
		selection: select ? EditorSelection.range(from, from + insert.length) : undefined,
		scrollIntoView: true,
		userEvent: "input.tools",
	});
	return true;
}

export function applyLineOp(view: EditorView, op: LineOp): boolean {
	const r = lineRange(view);
	const text = view.state.sliceDoc(r.from, r.to);
	return replace(view, r.from, r.to, LINE_OPS[op](text.split("\n")).join("\n"), !r.whole);
}

/** Case conversion on each selection; an empty selection converts the word at the cursor. */
export function applyCase(view: EditorView, op: CaseOp): boolean {
	const { state } = view;
	const changes: { from: number; to: number; insert: string }[] = [];
	for (const r of state.selection.ranges) {
		const range = r.empty ? state.wordAt(r.head) : r;
		if (!range) continue;
		const text = state.sliceDoc(range.from, range.to);
		const out = CASE_OPS[op](text);
		if (out !== text) changes.push({ from: range.from, to: range.to, insert: out });
	}
	if (!changes.length) return false;
	view.dispatch({ changes, userEvent: "input.tools" });
	return true;
}

/** Transform the selection, or the whole document when nothing is selected. Throws on invalid input. */
export function applyTransform(view: EditorView, fn: (text: string) => string): boolean {
	const sel = view.state.selection.main;
	const from = sel.empty ? 0 : sel.from;
	const to = sel.empty ? view.state.doc.length : sel.to;
	return replace(view, from, to, fn(view.state.sliceDoc(from, to)), !sel.empty);
}

export function applyIndent(view: EditorView, to: "spaces" | "tabs", tabSize: number): boolean {
	const r = lineRange(view);
	return replace(view, r.from, r.to, convertIndent(view.state.sliceDoc(r.from, r.to), to, tabSize), !r.whole);
}
