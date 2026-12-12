import { EditorView } from "@codemirror/view";
import { Component, Workspace } from "obsidian";

/** The part of a visual viewport we need (lets tests pass a stand-in). */
export interface ViewportLike extends EventTarget {
	height: number;
	offsetTop: number;
}

/** Obsidian's mobile app exposes the Capacitor keyboard plugin; its events carry the keyboard height. */
interface KeyboardListenerHandle {
	remove: () => unknown;
}
interface CapacitorKeyboard {
	hide?: () => unknown;
	addListener: (
		event: "keyboardWillShow" | "keyboardDidShow" | "keyboardWillHide" | "keyboardDidHide",
		cb: (info?: { keyboardHeight?: number }) => void,
	) => KeyboardListenerHandle | Promise<KeyboardListenerHandle>;
}
function capacitorKeyboard(): CapacitorKeyboard | null {
	const cap = (activeWindow as unknown as { Capacitor?: { Plugins?: { Keyboard?: CapacitorKeyboard } } }).Capacitor;
	const kb = cap?.Plugins?.Keyboard;
	return kb && typeof kb.addListener === "function" ? kb : null;
}

/**
 * Obsidian fades sidebar content just above its floating controls; keep this much clear above anything
 * that covers or sits under the notepad's bottom.
 */
export const FADE_MARGIN = 28;
/** A drawer control taller than this is expanded (e.g. the view switcher's list is open): not a resting bar. */
const EXPANDED_HEIGHT = 140;
/** Obsidian's mobile drawer controls (view switcher, file info / sync, nav buttons) across recent versions. */
const DRAWER_CONTROLS = ".workspace-drawer-tab-options, .workspace-drawer-header, .workspace-drawer-active-tab-header, .workspace-drawer .nav-buttons-container";

function px(v: string): number {
	const n = parseFloat(v);
	return Number.isFinite(n) ? n : 0;
}

/** Obsidian's drawer controls at the bottom of the drawer that holds `root`. */
export function drawerControls(root: HTMLElement): HTMLElement[] {
	const drawer = root.closest(".workspace-drawer");
	if (!drawer) return [];
	const r = root.getBoundingClientRect();
	const out: HTMLElement[] = [];
	drawer.querySelectorAll<HTMLElement>(DRAWER_CONTROLS).forEach((el) => {
		if (el.contains(root) || root.contains(el)) return;
		const c = el.getBoundingClientRect();
		// Only controls at the bottom of the drawer (below the notepad's top half) count.
		if (c.height > 0 && c.width > 0 && c.bottom > r.top + r.height / 2) out.push(el);
	});
	return out;
}

/**
 * Top of the resting drawer controls (Infinity if none), or null while one is expanded (a popup list is open):
 * measuring then would treat the open list as a permanent bar.
 */
export function drawerControlsTop(controls: HTMLElement[]): number | null {
	let top = Infinity;
	for (const el of controls) {
		const c = el.getBoundingClientRect();
		if (c.height > EXPANDED_HEIGHT) return null;
		top = Math.min(top, c.top);
	}
	return top;
}

/** Bottom edge of any fade mask an ancestor applies over the notepad (else Infinity). */
export function maskFadeTop(root: HTMLElement): number {
	let top = Infinity;
	for (let a = root.parentElement; a && a !== activeDocument.body; a = a.parentElement) {
		const cs = getComputedStyle(a);
		const m = cs.getPropertyValue("mask-image") || cs.getPropertyValue("-webkit-mask-image");
		if (!m || m === "none" || !m.includes("gradient")) continue;
		const sizes = [...m.matchAll(/(\d+(?:\.\d+)?)px/g)].map((x) => parseFloat(x[1])).filter((n) => n > 0 && n <= 160);
		const fade = sizes.length ? Math.max(...sizes) : FADE_MARGIN;
		top = Math.min(top, a.getBoundingClientRect().bottom - fade);
	}
	return top;
}

/**
 * Keeps the notepad clear of what covers its bottom on phones and tablets:
 *  - the on-screen keyboard (iOS lays it over the page), read from the visual viewport, Obsidian's
 *    --keyboard-height and the app's keyboard events, whichever reports it;
 *  - Obsidian's sidebar controls (view switcher, file info) and the fade it draws above them.
 * Pads the notepad's bottom by the covered height and scrolls the cursor back into view.
 */
export class BottomInset {
	private inset = 0;
	private frame = 0;
	/** Keyboard height from the app's keyboard events (0 when hidden or not reported). */
	private eventKeyboard = 0;
	private ro: ResizeObserver | null = null;
	private observed = new WeakSet<HTMLElement>();
	last: Record<string, number> = {};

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
		const kb = capacitorKeyboard();
		if (kb) {
			const on = (event: "keyboardWillShow" | "keyboardDidShow" | "keyboardWillHide" | "keyboardDidHide", show: boolean) => {
				const handle = kb.addListener(event, (info) => {
					this.eventKeyboard = show ? info?.keyboardHeight ?? 0 : 0;
					check();
				});
				this.owner.register(() => void Promise.resolve(handle).then((h) => h.remove()));
			};
			on("keyboardWillShow", true);
			on("keyboardDidShow", true);
			on("keyboardWillHide", false);
			on("keyboardDidHide", false);
		}
		this.owner.registerDomEvent(activeWindow, "resize", check);
		// Focusing the editor opens the keyboard; touching the notepad means its drawer is open and settled.
		this.owner.registerDomEvent(this.root, "focusin", check);
		this.owner.registerDomEvent(this.root, "focusout", () => window.setTimeout(check, 300));
		this.owner.registerDomEvent(this.root, "pointerdown", check);
		this.owner.registerEvent(this.workspace.on("layout-change", check));
		this.owner.registerEvent(this.workspace.on("active-leaf-change", check));
		const ro = new ResizeObserver(check);
		this.ro = ro;
		ro.observe(this.root);
		ro.observe(activeDocument.body);
		// The drawer slides in after the view opens, and the keyboard animates: check again once settled.
		const timers = [150, 500, 1200].map((ms) => window.setTimeout(check, ms));
		this.owner.register(() => {
			ro.disconnect();
			timers.forEach((t) => window.clearTimeout(t));
			if (this.frame) activeWindow.cancelAnimationFrame(this.frame);
			this.apply(0);
			this.root.removeClass("np-keyboard-open");
		});
		this.update();
	}

	private schedule() {
		if (this.frame) return;
		this.frame = activeWindow.requestAnimationFrame(() => {
			this.frame = 0;
			this.update();
		});
		// Keyboard and drawer animations outlast one frame: measure again once they have finished.
		window.setTimeout(() => this.update(), 350);
		window.setTimeout(() => this.update(), 900);
	}

	/** Keyboard height Obsidian publishes as a CSS variable on the body. */
	private cssKeyboard(): number {
		return px(getComputedStyle(activeDocument.body).getPropertyValue("--keyboard-height"));
	}

	update() {
		const r = this.root.getBoundingClientRect();
		// Hidden or off screen (drawer closed): nothing to measure.
		if (r.height === 0 || r.bottom <= 0 || r.top >= activeWindow.innerHeight) return;
		const controls = drawerControls(this.root);
		for (const el of controls) {
			if (this.observed.has(el)) continue;
			this.observed.add(el);
			this.ro?.observe(el);
		}
		const controlsTop = drawerControlsTop(controls);
		const ih = activeWindow.innerHeight;
		const vv = this.vv;
		const vvBottom = vv ? vv.offsetTop + vv.height : ih;
		const kbHeight = Math.max(this.cssKeyboard(), this.eventKeyboard);
		// The keyboard only matters while the notepad is being typed in. Once it loses focus the keyboard is
		// going away (or belongs to something else), and lingering keyboard values must not keep it shrunk.
		const focused = this.root.contains(activeDocument.activeElement);
		const keyboardTop = focused ? Math.min(vvBottom, kbHeight > 0 ? ih - kbHeight : ih) : ih;
		const keyboardOpen = keyboardTop < ih - 40;
		this.root.toggleClass("np-keyboard-open", keyboardOpen);
		let visible = Math.min(r.bottom, keyboardTop);
		if (!keyboardOpen) {
			// The view switcher's list is open: keep the current layout; it re-measures when the list closes.
			if (controlsTop === null) return;
			visible = Math.min(visible, controlsTop - FADE_MARGIN, maskFadeTop(this.root));
		}
		// Padding sits inside the element, so its edges don't move as we pad it.
		const inset = Math.max(0, Math.round(r.bottom - visible));
		this.last = { innerHeight: ih, vvBottom: Math.round(vvBottom), cssKeyboard: this.cssKeyboard(), eventKeyboard: this.eventKeyboard, focused: focused ? 1 : 0, keyboardTop: Math.round(keyboardTop), rootBottom: Math.round(r.bottom), controlsTop: controlsTop === null ? -1 : Math.round(controlsTop), maskTop: Math.round(maskFadeTop(this.root)), inset };
		this.apply(inset);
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

	/** Dismiss the on-screen keyboard: blur the editor (enough on iOS and Android) and ask the app to hide it. */
	hideKeyboard() {
		const active = activeDocument.activeElement as HTMLElement | null;
		if (active && this.root.contains(active) && typeof active.blur === "function") active.blur();
		try {
			void Promise.resolve(capacitorKeyboard()?.hide?.()).catch(() => undefined);
		} catch {
			/* older app builds without Keyboard.hide */
		}
		this.root.removeClass("np-keyboard-open");
		this.schedule();
	}

	/** Plain-text description of the mobile layout, for bug reports. */
	report(version: string): string {
		this.update();
		const lines = [`Notepad Sidebar ${version}`, `inset: ${JSON.stringify(this.last)}`, `capacitor keyboard: ${capacitorKeyboard() ? "yes" : "no"}`, "ancestors:"];
		for (let a: HTMLElement | null = this.root; a && a !== activeDocument.documentElement; a = a.parentElement) {
			const cs = getComputedStyle(a);
			const b = a.getBoundingClientRect();
			const mask = cs.getPropertyValue("mask-image") || cs.getPropertyValue("-webkit-mask-image");
			lines.push(`  ${a.tagName.toLowerCase()}.${[...a.classList].join(".")} top=${Math.round(b.top)} bottom=${Math.round(b.bottom)} pb=${cs.paddingBottom} pos=${cs.position}${mask && mask !== "none" ? ` mask=${mask}` : ""}`);
		}
		const drawer = this.root.closest(".workspace-drawer");
		if (drawer) {
			lines.push("drawer children:");
			drawer.querySelectorAll<HTMLElement>(":scope > *, :scope > * > *").forEach((el) => {
				const b = el.getBoundingClientRect();
				lines.push(`  ${el.tagName.toLowerCase()}.${[...el.classList].join(".")} top=${Math.round(b.top)} bottom=${Math.round(b.bottom)}${el.contains(this.root) ? " (contains notepad)" : ""}`);
			});
		}
		const r = this.root.getBoundingClientRect();
		lines.push("at bottom:");
		for (const dy of [2, 20, 40, 60]) {
			const el = activeDocument.elementFromPoint(r.left + r.width / 2, r.bottom - dy);
			lines.push(`  -${dy}px: ${el ? `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}${this.root.contains(el) ? " (notepad)" : ""}` : "none"}`);
		}
		return lines.join("\n");
	}
}
