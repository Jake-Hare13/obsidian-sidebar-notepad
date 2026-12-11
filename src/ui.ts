import { Menu, getIconIds, setIcon } from "obsidian";

/** A Menu that always uses Obsidian's own styling, even when "Native menus" is on. */
export function newMenu(): Menu {
	const m = new Menu();
	if (typeof (m as any).setUseNativeMenu === "function") m.setUseNativeMenu(false);
	(m as any).dom?.addClass?.("np-menu");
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

/** Set CSS custom properties (uses Obsidian's setCssProps, with a fallback for older builds). */
export function setCssVars(el: HTMLElement, props: Record<string, string>) {
	const anyEl = el as any;
	if (typeof anyEl.setCssProps === "function") anyEl.setCssProps(props);
	else for (const k in props) el.style.setProperty(k, props[k]);
}
