import { EditorView } from "@codemirror/view";
import { Component } from "obsidian";

/** The part of a visual viewport we need (lets tests pass a stand-in). */
export interface ViewportLike extends EventTarget {
	height: number;
	offsetTop: number;
}

/** How many pixels of an element whose bottom edge is at `bottom` sit below the visible viewport. */
export function keyboardOverlap(bottom: number, vv: { height: number; offsetTop: number }): number {
	return Math.max(0, Math.round(bottom - (vv.offsetTop + vv.height)));
}

/**
 * On iOS the on-screen keyboard covers the page instead of resizing it, so a full-height editor keeps
 * typing behind the keyboard. This pads the notepad's bottom by the covered amount (the editor shrinks
 * to the visible area) and scrolls the cursor back into view.
 */
export class KeyboardInset {
	private inset = 0;
	private frame = 0;

	constructor(
		private owner: Component,
		private root: HTMLElement,
		private focusedEditor: () => EditorView | null,
		private vv: ViewportLike | null = activeWindow.visualViewport,
	) {}

	start() {
		const vv = this.vv;
		if (!vv) return;
		const onChange = () => this.schedule();
		vv.addEventListener("resize", onChange);
		vv.addEventListener("scroll", onChange);
		this.owner.register(() => {
			vv.removeEventListener("resize", onChange);
			vv.removeEventListener("scroll", onChange);
			if (this.frame) activeWindow.cancelAnimationFrame(this.frame);
			this.apply(0);
		});
		// Opening the keyboard is triggered by focusing the editor; re-check once it has settled.
		this.owner.registerDomEvent(this.root, "focusin", onChange);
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
		if (!this.vv) return;
		// Padding sits inside the element, so its bottom edge doesn't move as we pad it.
		this.apply(keyboardOverlap(this.root.getBoundingClientRect().bottom, this.vv));
	}

	private apply(inset: number) {
		if (inset === this.inset) return;
		const opened = inset > this.inset;
		this.inset = inset;
		this.root.setCssProps({ "--np-keyboard-inset": `${inset}px` });
		this.root.toggleClass("is-keyboard-open", inset > 0);
		if (!opened) return;
		const ed = this.focusedEditor();
		if (!ed?.hasFocus) return;
		ed.requestMeasure();
		ed.dispatch({ effects: EditorView.scrollIntoView(ed.state.selection.main.head, { y: "nearest", yMargin: 32 }) });
	}
}
