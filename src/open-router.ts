import { Keymap, Platform, TFile, getLinkpath, normalizePath } from "obsidian";
import type NotepadSidebarPlugin from "./main";
import { OPENABLE_EXTENSIONS } from "./languages";

export type OpenTarget = "sidebar" | "obsidian" | "system";

export const OPEN_TARGETS: Record<OpenTarget, string> = {
	sidebar: "Notepad Sidebar",
	obsidian: "Obsidian (default behavior)",
	system: "System default app",
};

/** Targets that hand the file to another program (desktop only). */
export const EXTERNAL_TARGETS: OpenTarget[] = ["system"];

/** Older settings may name targets that no longer exist (Notepad++, VS Code, …): fall back to the sidebar. */
export function normalizeTarget(t: unknown): OpenTarget {
	return t === "obsidian" || t === "system" || t === "sidebar" ? t : "sidebar";
}

/**
 * Decides where vault files open: the notepad sidebar, Obsidian itself, or the system default app
 * (through Obsidian's own handler — no Node.js APIs). Hooks file-explorer clicks, links, and Obsidian's
 * "open with default app" fallback.
 */
export class OpenRouter {
	private originalOpenWithDefault: ((path: string) => unknown) | null = null;

	constructor(private plugin: NotepadSidebarPlugin) {}

	private get app() {
		return this.plugin.app;
	}
	private get s() {
		return this.plugin.settings;
	}

	install() {
		this.installLinkHook();
		// 1. Clicks in the file explorer (capture phase, before Obsidian handles them).
		this.plugin.registerDomEvent(document, "click", (evt: MouseEvent) => this.onExplorerClick(evt), { capture: true });

		// 2. Obsidian's fallback for file types it can't open itself (.txt, .sh, …).
		const app = this.app as any;
		if (typeof app.openWithDefaultApp === "function") {
			const original = app.openWithDefaultApp;
			this.originalOpenWithDefault = (p: string) => original.call(app, p);
			const self = this;
			app.openWithDefaultApp = function (path: string) {
				const f = self.app.vault.getAbstractFileByPath(path);
				if (f instanceof TFile && self.shouldHandle(f) && self.s.openTarget !== "system") {
					void self.open(f);
					return;
				}
				return original.apply(this, arguments as any);
			};
			this.plugin.register(() => {
				if (app.openWithDefaultApp !== original) app.openWithDefaultApp = original;
			});
		}
	}

	/** Patch link opening so [[links]] to handled files follow the setting. Ctrl/Cmd-click (new tab) is left alone. */
	installLinkHook() {
		const ws = this.app.workspace as any;
		const original = ws.openLinkText;
		if (typeof original !== "function") return;
		const self = this;
		ws.openLinkText = function (linktext: string, sourcePath: string, newLeaf?: unknown) {
			if (!newLeaf && typeof linktext === "string") {
				const f = self.app.metadataCache.getFirstLinkpathDest(getLinkpath(linktext), sourcePath ?? "");
				if (f && self.shouldHandle(f)) {
					void self.open(f);
					return Promise.resolve();
				}
			}
			return original.apply(this, arguments as any);
		};
		this.plugin.register(() => {
			if (ws.openLinkText !== original) ws.openLinkText = original;
		});
	}

	/** Should a click on this file be redirected according to the settings? */
	shouldHandle(f: TFile): boolean {
		if (this.s.openTarget === "obsidian") return false;
		const ext = f.extension.toLowerCase();
		if (ext === "md") {
			if (!this.s.openNotesFolderNotes) return false;
			const folder = normalizePath(this.s.notesFolder || "Notepad");
			return f.path.startsWith(folder + "/");
		}
		return this.s.openTextFiles && OPENABLE_EXTENSIONS.has(ext);
	}

	private onExplorerClick(evt: MouseEvent) {
		const target = evt.target as HTMLElement | null;
		if (!target || target.isContentEditable) return;
		const title = target.closest(".nav-file-title[data-path]");
		if (!title || !title.closest(".nav-files-container, .workspace-leaf-content[data-type='file-explorer']")) return;
		// Ctrl/Cmd/Shift/Alt-click keep Obsidian's own behaviour (multi-select, new tab, …).
		if (evt.button !== 0 || Keymap.isModEvent(evt) || evt.shiftKey || evt.altKey) return;
		const f = this.app.vault.getAbstractFileByPath(title.getAttribute("data-path") ?? "");
		if (!(f instanceof TFile) || !this.shouldHandle(f)) return;
		evt.preventDefault();
		evt.stopPropagation();
		evt.stopImmediatePropagation();
		void this.open(f);
	}

	/** Open a file with the configured target. Used by the explorer hook and the notes directory panel. */
	async open(f: TFile, target: OpenTarget = this.s.openTarget) {
		if (!Platform.isDesktopApp && target === "system") target = "sidebar";
		switch (target) {
			case "obsidian":
				if (f.extension.toLowerCase() === "md") return this.app.workspace.getLeaf(false).openFile(f);
				return this.openWithSystem(f);
			case "system":
				return this.openWithSystem(f);
			default:
				return this.plugin.openFileInNotepad(f);
		}
	}

	private openWithSystem(f: TFile) {
		if (this.originalOpenWithDefault) this.originalOpenWithDefault(f.path);
		else (this.app as any).openWithDefaultApp?.(f.path);
	}
}
