import { EditorState, Extension, Range, StateEffect } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { App, TFile } from "obsidian";

/**
 * Inline images, like Obsidian's live preview:
 *  - pasting (or dropping) an image saves it to the vault's attachment folder and inserts an embed link;
 *  - `![[image.png]]`, `![[image.png|300]]` and `![alt](path or https://…)` show the picture in place of the
 *    link, except while the cursor is on the link, so it stays editable.
 * The file stays plain text; the picture lives in the vault as its own file.
 */

export const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"];

const MIME_EXT: Record<string, string> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/gif": "gif",
	"image/webp": "webp",
	"image/bmp": "bmp",
	"image/svg+xml": "svg",
	"image/avif": "avif",
};

export interface ImageEmbed {
	from: number;
	to: number;
	/** Vault link path (for ![[…]] and relative ![](…)) or an http(s)/data URL. */
	target: string;
	width?: number;
	external: boolean;
}

const WIKI = /!\[\[([^\]|#^\n]+)(?:#[^\]|\n]*)?(?:\|([^\]\n]*))?\]\]/g;
const MD = /!\[([^\]\n]*)\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+"[^"\n]*")?\s*\)/g;

/** Image embeds in a piece of text (offsets relative to `offset`). */
export function findImageEmbeds(text: string, offset = 0): ImageEmbed[] {
	const out: ImageEmbed[] = [];
	for (const m of text.matchAll(WIKI)) {
		const target = m[1].trim();
		if (!isImagePath(target)) continue;
		const size = (m[2] ?? "").trim().match(/^(\d+)(?:x\d+)?$/);
		out.push({ from: offset + m.index, to: offset + m.index + m[0].length, target, width: size ? parseInt(size[1], 10) : undefined, external: false });
	}
	for (const m of text.matchAll(MD)) {
		let target = m[2].replace(/^<|>$/g, "");
		const external = /^(https?:|data:image\/)/i.test(target);
		if (!external) {
			try {
				target = decodeURIComponent(target);
			} catch {
				/* keep as written */
			}
			if (!isImagePath(target)) continue;
		}
		const size = m[1].match(/\|(\d+)(?:x\d+)?$/);
		out.push({ from: offset + m.index, to: offset + m.index + m[0].length, target, width: size ? parseInt(size[1], 10) : undefined, external });
	}
	return out.sort((a, b) => a.from - b.from);
}

function isImagePath(p: string): boolean {
	const ext = p.split(/[?#]/)[0].split(".").pop()?.toLowerCase() ?? "";
	return IMAGE_EXTENSIONS.includes(ext);
}

/**
 * When a picture changes size (loads, or fits a resized pane), the editor has to re-read its line's height.
 * CodeMirror only does that after redrawing something, and in a short note the content area's height
 * (which fills the pane) doesn't change, so asking it to re-measure isn't enough. Bumping `rev` makes the
 * widgets unequal; updateDOM then keeps the existing element, so nothing reloads, but the line counts as
 * redrawn and gets measured.
 */
const sizeChanged = new WeakMap<EditorView, number>();
function onImageResize(view: EditorView) {
	if (sizeChanged.has(view)) return;
	sizeChanged.set(
		view,
		window.setTimeout(() => {
			sizeChanged.delete(view);
			if (view.dom.isConnected) view.dispatch({ effects: refreshImages.of(null) });
		}, 0),
	);
}

/** Size observers, keyed by the widget element (which outlives a single widget object via updateDOM). */
const observers = new WeakMap<HTMLElement, ResizeObserver>();

class ImageWidget extends WidgetType {
	constructor(
		readonly src: string,
		readonly alt: string,
		readonly width: number | undefined,
		readonly rev: number,
	) {
		super();
	}
	eq(other: ImageWidget) {
		return other.src === this.src && other.width === this.width && other.rev === this.rev;
	}
	updateDOM(dom: HTMLElement) {
		// Same picture, new revision: keep the element (and its observer) as is.
		const img = dom.querySelector("img");
		return !!img && img.getAttribute("src") === this.src && (img.style.getPropertyValue("--np-image-width") || "") === (this.width ? `${this.width}px` : "");
	}
	toDOM(view: EditorView) {
		const wrap = createSpan({ cls: "np-inline-image" });
		const img = wrap.createEl("img", { attr: { src: this.src, alt: this.alt, draggable: "false" } });
		if (this.width) img.setCssProps({ "--np-image-width": `${this.width}px` });
		// The line's height follows the picture (loading, fitting the pane, resizing): keep line numbers in step.
		let last = -1;
		const ro = new ResizeObserver(() => {
			const h = img.offsetHeight;
			if (h === last) return;
			last = h;
			onImageResize(view);
		});
		ro.observe(img);
		observers.set(wrap, ro);
		img.addEventListener("error", () => {
			wrap.empty();
			wrap.addClass("is-missing");
			wrap.setText(`Image not found: ${this.alt}`);
			onImageResize(view);
		});
		return wrap;
	}
	destroy(dom: HTMLElement) {
		observers.get(dom)?.disconnect();
		observers.delete(dom);
	}
	get estimatedHeight() {
		return 160;
	}
	ignoreEvent() {
		return false;
	}
}

/** Where a vault embed points, as a URL the editor can show (null if the file doesn't exist). */
export function resolveImage(app: App, e: ImageEmbed, sourcePath: string): string | null {
	if (e.external) return e.target;
	const file = app.metadataCache.getFirstLinkpathDest(e.target, sourcePath) ?? app.vault.getFileByPath(e.target);
	return file ? app.vault.getResourcePath(file) : null;
}

/** Inline image previews for one tab. `sourcePath` is the tab's file (links resolve relative to it). */
export function inlineImagesExtension(app: App, sourcePath: () => string): Extension {
	let rev = 0;
	const build = (view: EditorView): DecorationSet => {
		const { state } = view;
		const sel = state.selection.ranges;
		const decos: Range<Decoration>[] = [];
		for (const { from, to } of view.visibleRanges) {
			const a = state.doc.lineAt(from).from;
			const b = state.doc.lineAt(to).to;
			for (const e of findImageEmbeds(state.sliceDoc(a, b), a)) {
				// Show the link itself while the cursor or selection touches it, so it can be edited.
				if (sel.some((r) => r.from <= e.to && r.to >= e.from)) continue;
				const src = resolveImage(app, e, sourcePath());
				if (!src) continue;
				decos.push(Decoration.replace({ widget: new ImageWidget(src, e.target, e.width, rev) }).range(e.from, e.to));
			}
		}
		return Decoration.set(decos, true);
	};
	// Pictures fit the visible text area (not the line, which can be wider when word wrap is off).
	const fitWidth = (view: EditorView) =>
		view.requestMeasure({
			read: (v) => {
				const gutters = v.dom.querySelector<HTMLElement>(".cm-gutters")?.offsetWidth ?? 0;
				return Math.max(80, v.scrollDOM.clientWidth - gutters - 24);
			},
			write: (w, v) => {
				if (v.dom.style.getPropertyValue("--np-image-max-width") === `${w}px`) return;
				v.dom.setCssProps({ "--np-image-max-width": `${w}px` });
			},
		});
	const plugin = ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;
			constructor(view: EditorView) {
				this.decorations = build(view);
				fitWidth(view);
			}
			update(u: ViewUpdate) {
				if (u.transactions.some((t) => t.effects.some((e) => e.is(refreshImages)))) rev++;
				if (u.docChanged || u.viewportChanged || u.selectionSet || u.transactions.some((t) => t.effects.some((e) => e.is(refreshImages))))
					this.decorations = build(u.view);
				if (u.geometryChanged) fitWidth(u.view);
			}
		},
		{ decorations: (v) => v.decorations },
	);
	return plugin;
}

/** Re-resolve images (e.g. after a pasted file was written or a file was renamed). */
export const refreshImages = StateEffect.define<null>();

/** A name for a pasted image, like Obsidian's own ("Pasted image 20261218124501.png"). */
export function pastedImageName(mime: string, now = new Date()): string {
	const p = (n: number) => String(n).padStart(2, "0");
	const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
	return `Pasted image ${stamp}.${MIME_EXT[mime] ?? "png"}`;
}

/** Image files carried by a paste or drop. */
export function imageFiles(data: DataTransfer | null): File[] {
	if (!data) return [];
	return Array.from(data.files).filter((f) => f.type.startsWith("image/"));
}

/** Save images into the vault (attachment folder for `sourcePath`) and return embed links for them. */
export async function saveImages(app: App, files: File[], sourcePath: string): Promise<string[]> {
	const links: string[] = [];
	for (const f of files) {
		const name = pastedImageName(f.type);
		const path = await app.fileManager.getAvailablePathForAttachment(name, sourcePath);
		const file: TFile = await app.vault.createBinary(path, await f.arrayBuffer());
		const link = app.fileManager.generateMarkdownLink(file, sourcePath);
		links.push(link.startsWith("!") ? link : `!${link}`);
	}
	return links;
}

/** Insert links at the cursor (each image on its own line). */
export function insertImageLinks(view: EditorView, links: string[], at?: number) {
	const state: EditorState = view.state;
	const pos = at ?? state.selection.main.from;
	const end = at ?? state.selection.main.to;
	const line = state.doc.lineAt(pos);
	const before = pos > line.from && state.sliceDoc(pos - 1, pos) !== "\n" ? "\n" : "";
	const after = end < state.doc.lineAt(end).to ? "\n" : "";
	const text = before + links.join("\n") + after;
	view.dispatch({ changes: { from: pos, to: end, insert: text }, selection: { anchor: pos + before.length + links.join("\n").length }, scrollIntoView: true, userEvent: "input.paste" });
}

/** Paste/drop handler: images become vault files + embed links. Returns true when it handled the event. */
export function imageEventHandlers(app: App, sourcePath: () => string, onError: (e: unknown) => void): Extension {
	const handle = (files: File[], view: EditorView, at?: number) => {
		void saveImages(app, files, sourcePath())
			.then((links) => {
				if (links.length) insertImageLinks(view, links, at);
			})
			.catch(onError);
	};
	return EditorView.domEventHandlers({
		paste: (e, view) => {
			const files = imageFiles(e.clipboardData);
			if (!files.length || view.state.readOnly) return false;
			e.preventDefault();
			handle(files, view);
			return true;
		},
		drop: (e, view) => {
			const files = imageFiles(e.dataTransfer);
			if (!files.length || view.state.readOnly) return false;
			e.preventDefault();
			const at = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? undefined;
			handle(files, view, at);
			return true;
		},
	});
}
