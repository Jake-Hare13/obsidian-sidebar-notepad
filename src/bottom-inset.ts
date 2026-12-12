import { EditorView } from "@codemirror/view";
import { Component, Workspace } from "obsidian";

/** The part of a visual viewport we need (lets tests pass a stand-in). */
export interface ViewportLike extends EventTarget {
	height: number;
	offsetTop: number;
}

/** How far above the covered area the content should end (Obsidian fades content just above its floating bar). */
const FADE_MARGIN = 8;
/** How far up from the bottom we look for floating controls. */
const SCAN_HEIGHT = 240;
const SCAN_STEP = 4;

/**
 * Lowest y (in viewport pixels) that is still uncovered, scanning up from `bottom`.
 * Anything at the sample points that isn't part of `root` counts as covering it.
 */
export function uncoveredBottom(root: HTMLElement, bottom: number, doc: Document = activeDocument): number {
	const r = root.getBoundingClientRect();
	const xs = [r.left + r.width * 0.25, r.left + r.width * 0.5, r.left + r.width * 0.75];
	let top = bottom;
	for (let y = bottom - 1; y > bottom - SCAN_HEIGHT && y > r.top; y -= SCAN_STEP) {
		for (const x of xs) {
			const el = doc.elementFromPoint(x, y);
			if (el && !root.contains(el) && !el.contains(root)) {
				top = Math.min(top, y);
				break;
			}
		}
	}
	return top < bottom ? top - FADE_MARGIN : bottom;
}

/**
 * Keeps the notepad clear of whatever covers its bottom on phones and tablets:
 *  - the on-screen keyboard (iOS lays it over the page instead of resizing it), and
 *  - Obsidian's floating sidebar controls (view switcher, file info) at the bottom of the drawer.
 * Pads the notepad's bottom by the covered height, so the editor and status bar end above it,
 * and scrolls the cursor back into view when the keyboard opens.
 */
export class BottomInset {
	private inset = 0;
	private frame = 0;

	constructor(
		private owner: Component,
		private root: HTMLElement,
		private workspace: Workspace,
		private focusedEditor: () => EditorView | null,
		private vv: ViewportLike | null = activeWindow.visualViewport,
	) {}

	start() {
		const check = () => this.schedule();
		const vv = this.vv;
		if (vv) {
			vv.addEventListener("resize", check);
			vv.addEventListener("scroll", check);
			this.owner.register(() => {
				vv.removeEventListener("resize", check);
				vv.removeEventListener("scroll", check);
			});
		}
		this.owner.registerDomEvent(activeWindow, "resize", check);
		// Focusing the editor opens the keyboard; touching the notepad means its drawer is open and settled.
		this.owner.registerDomEvent(this.root, "focusin", check);
		this.owner.registerDomEvent(this.root, "pointerdown", check);
		this.owner.registerEvent(this.workspace.on("layout-change", check));
		this.owner.registerEvent(this.workspace.on("active-leaf-change", check));
		const ro = new ResizeObserver(check);
		ro.observe(this.root);
		// The drawer slides in after the view opens: check again once it has arrived.
		const timers = [150, 500, 1200].map((ms) => window.setTimeout(check, ms));
		this.owner.register(() => {
			ro.disconnect();
			timers.forEach((t) => window.clearTimeout(t));
			if (this.frame) activeWindow.cancelAnimationFrame(this.frame);
			this.apply(0);
		});
		this.update();
	}

	private schedule() {
		if (this.frame) return;
		this.frame = activeWindow.requestAnimationFrame(() => {
			this.frame = 0;
			this.update();
		});
	}

	update() {
		const r = this.root.getBoundingClientRect();
		// Hidden or off screen (drawer closed): nothing to measure.
		if (r.height === 0 || r.bottom <= 0 || r.top >= activeWindow.innerHeight) return;
		// Padding sits inside the element, so its edges don't move as we pad it.
		const vv = this.vv;
		const keyboardTop = vv ? vv.offsetTop + vv.height : r.bottom;
		const visible = uncoveredBottom(this.root, Math.min(r.bottom, keyboardTop));
		this.apply(Math.max(0, Math.round(r.bottom - visible)));
	}

	private apply(inset: number) {
		if (inset === this.inset) return;
		const grew = inset > this.inset;
		this.inset = inset;
		this.root.setCssProps({ "--np-bottom-inset": `${inset}px` });
		this.root.toggleClass("has-bottom-inset", inset > 0);
		if (!grew) return;
		const ed = this.focusedEditor();
		if (!ed?.hasFocus) return;
		ed.requestMeasure();
		ed.dispatch({ effects: EditorView.scrollIntoView(ed.state.selection.main.head, { y: "nearest", yMargin: 32 }) });
	}
}
