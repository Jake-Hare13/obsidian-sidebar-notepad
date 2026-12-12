import { Menu, getIconIds, setIcon } from "obsidian";
import { menuDom } from "./internals";

/** A Menu that always uses Obsidian's own styling, even when "Native menus" is on. */
export function newMenu(): Menu {
	const m = new Menu();
	m.setUseNativeMenu(false);
	menuDom(m)?.addClass("np-menu");
	return m;
}

/** setIcon with a fallback for icon names missing from older Obsidian builds. */
export function icon(el: HTMLElement, name: string, fallback = "circle") {
	el.empty();
	setIcon(el, name);
	if (!el.querySelector("svg")) setIcon(el, fallback);
}

let cachedAppIcon: string | null = null;

/** The plugin's icon: notebook-pen, or sticky-note on Obsidian builds whose icon set predates it. */
export function appIcon(): string {
	if (!cachedAppIcon) {
		let ids: string[] = [];
		try {
			ids = getIconIds();
		} catch {
			/* very old builds */
		}
		cachedAppIcon = ids.includes("lucide-notebook-pen") || ids.includes("notebook-pen") ? "notebook-pen" : "sticky-note";
	}
	return cachedAppIcon;
}

/** Set CSS custom properties on an element. */
export function setCssVars(el: HTMLElement, props: Record<string, string>) {
	el.setCssProps(props);
}
