import { Editor, Notice, Plugin, TAbstractFile, TFile, TFolder, WorkspaceLeaf, normalizePath } from "obsidian";
import { DEFAULT_SETTINGS, NotepadSettingTab, NotepadSettings } from "./settings";
import { NotepadView, VIEW_TYPE_NOTEPAD } from "./view";
import { OPENABLE_EXTENSIONS, getLanguage, languageFromExtension } from "./languages";
import { OpenFileModal, choose } from "./modals";
import { OpenRouter, normalizeTarget } from "./open-router";
import { appIcon } from "./ui";

export interface NotepadTab {
	id: string;
	title: string;
	content: string;
	language: string;
	/** Vault path this tab is linked to, or null if it only lives in the session. */
	filePath: string | null;
	/** Whether the linked .md file wraps the content in a fenced code block. */
	fenced: boolean;
	dirty: boolean;
	/** Show rendered Markdown instead of the editor. */
	preview: boolean;
	/** Line endings to write when saving. */
	eol: "LF" | "CRLF";
	/** Follow mode (tail -f): read-only, reloads and scrolls to the end when the file changes. */
	follow?: boolean;
	/** Highlighted tokens (styles 1–5) and bookmarked line numbers, kept per tab. */
	styleTokens?: unknown;
	bookmarks?: number[];
	cursor: number;
	scrollTop: number;
}

export interface SessionData {
	tabs: NotepadTab[];
	activeTabId: string | null;
	/** Second editor pane in split view: which tab it shows and its share of the space. */
	split?: { tabId: string; ratio: number } | null;
	splitDirection?: "vertical" | "horizontal";
}

interface PluginData {
	settings?: Partial<NotepadSettings>;
	session?: SessionData;
}

export default class NotepadSidebarPlugin extends Plugin {
	settings: NotepadSettings = { ...DEFAULT_SETTINGS };
	session: SessionData = { tabs: [], activeTabId: null };
	private persistTimer: number | null = null;
	router!: OpenRouter;

	async onload() {
		const data = ((await this.loadData()) ?? {}) as PluginData;
		this.settings = { ...DEFAULT_SETTINGS, ...(data.settings ?? {}) };
		this.settings.openTarget = normalizeTarget(this.settings.openTarget);
		// "customOpenCommand" belonged to the removed external-app launchers.
		Reflect.deleteProperty(this.settings, "customOpenCommand");
		this.session = this.sanitizeSession(data.session);

		this.registerView(VIEW_TYPE_NOTEPAD, (leaf) => new NotepadView(leaf, this));
		this.router = new OpenRouter(this);
		this.router.install();
		this.addSettingTab(new NotepadSettingTab(this.app, this));
		this.addRibbonIcon(appIcon(), "Open notepad", () => this.activateView());

		this.addCommand({ id: "open", name: "Open", callback: () => this.activateView() });
		this.addCommand({ id: "new-tab", name: "New tab", callback: async () => (await this.activateView())?.newTab() });
		this.addCommand({
			id: "open-file",
			name: "Open vault file in notepad",
			callback: () => new OpenFileModal(this.app, (f) => void this.openFileInNotepad(f)).open(),
		});
		this.addCommand({
			id: "save-tab",
			name: "Save current tab to notes folder",
			callback: async () => {
				const v = await this.activateView();
				if (v) await v.saveTab(v.activeTab.id, false);
			},
		});
		this.addCommand({
			id: "save-tab-as",
			name: "Save current tab as…",
			callback: async () => {
				const v = await this.activateView();
				if (v) await v.saveTab(v.activeTab.id, true);
			},
		});
		this.addCommand({
			id: "append-to-daily-note",
			name: "Append current tab (or selection) to today's daily note",
			callback: async () => {
				const v = await this.activateView();
				if (v) await v.appendToDailyNote(v.activeTab.id);
			},
		});
		this.addCommand({
			id: "close-tab",
			name: "Close current tab",
			callback: async () => {
				const v = await this.activateView();
				if (v) await v.closeTab(v.activeTab.id);
			},
		});
		this.addCommand({
			id: "copy-mobile-layout-report",
			name: "Copy mobile layout report (for bug reports)",
			callback: async () => {
				const view = await this.activateView();
				const report = view?.bottomInset?.report(this.manifest.version) ?? `Notepad Sidebar ${this.manifest.version}: not on mobile`;
				await navigator.clipboard.writeText(report);
				new Notice("Mobile layout report copied");
			},
		});
		this.addCommand({ id: "toggle-split", name: "Toggle split view", callback: async () => (await this.activateView())?.toggleSplit() });
		this.addCommand({ id: "next-tab", name: "Next tab", callback: async () => (await this.activateView())?.cycleTab(1) });
		this.addCommand({ id: "prev-tab", name: "Previous tab", callback: async () => (await this.activateView())?.cycleTab(-1) });
		this.addCommand({
			id: "open-active-file",
			name: "Open current file in notepad",
			checkCallback: (checking) => {
				const f = this.app.workspace.getActiveFile();
				if (!f || !this.isOpenable(f)) return false;
				if (!checking) void this.openFileInNotepad(f);
				return true;
			},
		});
		this.addCommand({
			id: "send-selection",
			name: "Send selection to new notepad tab",
			editorCallback: (editor: Editor) => this.sendToNotepad(editor),
		});

		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (!(file instanceof TFile) || !this.isOpenable(file)) return;
				menu.addItem((i) => i.setTitle("Open in notepad").setIcon(appIcon()).onClick(() => this.openFileInNotepad(file)));
			})
		);
		this.registerEvent(
			this.app.workspace.on("editor-menu", (menu, editor) => {
				if (!editor.getSelection()) return;
				menu.addItem((i) => i.setTitle("Send selection to notepad").setIcon(appIcon()).onClick(() => this.sendToNotepad(editor)));
			})
		);

		this.registerEvent(this.app.vault.on("create", () => this.refreshFilePanels()));
		this.registerEvent(this.app.vault.on("modify", (f) => this.onFileModified(f)));
		this.registerEvent(this.app.vault.on("rename", (f, old) => this.onFileRenamed(f, old)));
		this.registerEvent(this.app.vault.on("delete", (f) => this.onFileDeleted(f)));

		// Last-chance flush when the window is closing.
		this.registerDomEvent(window, "beforeunload", () => this.persistNow());
	}

	onunload() {
		void this.persistNow();
	}

	// ───────────────────────────── session & persistence ─────────────────────────────

	private sanitizeSession(raw?: SessionData): SessionData {
		const tabs = (raw?.tabs ?? [])
			.filter((t) => t && typeof t.id === "string")
			.map((t): NotepadTab => ({
				id: t.id,
				title: t.title || "untitled",
				content: typeof t.content === "string" ? t.content : "",
				language: getLanguage(t.language).id,
				filePath: t.filePath ?? null,
				fenced: !!t.fenced,
				dirty: !!t.dirty,
				preview: !!t.preview,
				eol: t.eol === "CRLF" ? "CRLF" : "LF",
				follow: !!t.follow && !!t.filePath,
				styleTokens: t.styleTokens,
				bookmarks: Array.isArray(t.bookmarks) ? t.bookmarks.filter((n: unknown) => typeof n === "number") : [],
				cursor: t.cursor ?? 0,
				scrollTop: t.scrollTop ?? 0,
			}));
		const activeTabId = raw?.activeTabId ?? tabs[0]?.id ?? null;
		const sp = raw?.split;
		const split =
			sp && typeof sp.tabId === "string" && sp.tabId !== activeTabId && tabs.some((t) => t.id === sp.tabId)
				? { tabId: sp.tabId, ratio: typeof sp.ratio === "number" ? sp.ratio : 0.5 }
				: null;
		return { tabs, activeTabId, split, splitDirection: raw?.splitDirection === "horizontal" ? "horizontal" : "vertical" };
	}

	private views(): NotepadView[] {
		return this.app.workspace
			.getLeavesOfType(VIEW_TYPE_NOTEPAD)
			.map((l) => l.view)
			.filter((v): v is NotepadView => v instanceof NotepadView);
	}

	requestPersist() {
		if (this.persistTimer) window.clearTimeout(this.persistTimer);
		this.persistTimer = window.setTimeout(() => this.persistNow(), 400);
	}

	persistNow() {
		if (this.persistTimer) {
			window.clearTimeout(this.persistTimer);
			this.persistTimer = null;
		}
		for (const v of this.views()) v.flush();
		const data: PluginData = { settings: this.settings, session: this.session };
		return this.saveData(data);
	}

	async saveSettings() {
		await this.persistNow();
		for (const v of this.views()) v.applySettings();
	}

	createTab(init: Partial<NotepadTab> = {}): NotepadTab {
		return {
			id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
			title: init.title ?? this.nextUntitledName(),
			content: init.content ?? "",
			language: init.language ?? this.settings.defaultLanguage,
			filePath: init.filePath ?? null,
			fenced: init.fenced ?? false,
			dirty: init.dirty ?? false,
			preview: init.preview ?? false,
			eol: init.eol ?? this.settings.defaultEol,
			follow: init.follow ?? false,
			styleTokens: init.styleTokens,
			bookmarks: init.bookmarks ?? [],
			cursor: init.cursor ?? 0,
			scrollTop: 0,
		};
	}

	/** Lowest unused "new N", like Notepad++. */
	private nextUntitledName(): string {
		const prefix = this.settings.newTabPrefix || "new";
		const used = new Set(this.session.tabs.map((t) => t.title));
		let n = 1;
		while (used.has(`${prefix} ${n}`)) n++;
		return `${prefix} ${n}`;
	}

	async activateView(): Promise<NotepadView | null> {
		const { workspace } = this.app;
		let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_NOTEPAD)[0] ?? null;
		if (!leaf) {
			leaf = workspace.getRightLeaf(false);
			if (!leaf) return null;
			await leaf.setViewState({ type: VIEW_TYPE_NOTEPAD, active: true });
		}
		await workspace.revealLeaf(leaf);
		await leaf.loadIfDeferred();
		return leaf.view instanceof NotepadView ? leaf.view : null;
	}

	async openFileInNotepad(file: TFile) {
		const v = await this.activateView();
		await v?.openFile(file);
	}

	private async sendToNotepad(editor: Editor) {
		const text = editor.getSelection() || editor.getValue();
		const v = await this.activateView();
		v?.newTab({ content: text, dirty: !!text.trim() });
	}

	isOpenable(f: TFile) {
		return OPENABLE_EXTENSIONS.has(f.extension.toLowerCase());
	}

	// ───────────────────────────── file I/O ─────────────────────────────

	sanitizeName(name: string): string {
		return name.replace(/[\\/:*?"<>|#^[\]]/g, "-").replace(/\s+/g, " ").trim() || "untitled";
	}

	titleForPath(path: string): string {
		const name = path.split("/").pop() ?? path;
		return name.endsWith(".md") ? name.slice(0, -3) : name;
	}

	private extensionFor(tab: NotepadTab): string {
		if (this.settings.saveFormat === "markdown") return "md";
		return getLanguage(tab.language).ext[0] || "txt";
	}

	defaultPathFor(tab: NotepadTab): string {
		if (tab.filePath) return tab.filePath;
		const folder = normalizePath(this.settings.notesFolder || "Notepad");
		const base = this.sanitizeName(tab.title.replace(/\.[A-Za-z0-9]+$/, ""));
		const ext = this.extensionFor(tab);
		let path = normalizePath(`${folder}/${base}.${ext}`);
		let n = 1;
		while (this.app.vault.getAbstractFileByPath(path)) path = normalizePath(`${folder}/${base} ${n++}.${ext}`);
		return path;
	}

	/** Turn user input into a full vault path with an extension. */
	normalizeSavePath(input: string, tab: NotepadTab): string {
		let p = input.trim().replace(/^\/+/, "");
		if (!p.includes("/")) p = `${this.settings.notesFolder || "Notepad"}/${p}`;
		const last = p.split("/").pop() ?? "";
		if (!/\.[A-Za-z0-9]+$/.test(last)) p = `${p}.${this.extensionFor(tab)}`;
		const parts = p.split("/");
		const file = this.sanitizeName(parts.pop()!);
		return normalizePath([...parts, file].join("/"));
	}

	private serialize(tab: NotepadTab, path: string): { text: string; fenced: boolean } {
		const isMd = path.toLowerCase().endsWith(".md");
		const fenced = isMd && tab.language !== "markdown" && tab.language !== "plaintext";
		const eol = (s: string) => (tab.eol === "CRLF" ? s.replace(/\r?\n/g, "\r\n") : s);
		if (!fenced) return { text: eol(tab.content), fenced };
		const body = tab.content.replace(/\n+$/, "");
		const fence = body.includes("```") ? "~~~~" : "```";
		return { text: eol(`${fence}${getLanguage(tab.language).fence}\n${body}\n${fence}\n`), fenced };
	}

	parseFile(file: TFile, raw: string): { content: string; language: string; fenced: boolean; eol: "LF" | "CRLF" } {
		// Detect line endings (majority wins), then work with \n internally.
		const crlf = (raw.match(/\r\n/g) ?? []).length;
		const lf = (raw.match(/\n/g) ?? []).length - crlf;
		const eol: "LF" | "CRLF" = crlf > lf ? "CRLF" : "LF";
		const text = raw.replace(/\r\n?/g, "\n");
		const ext = file.extension.toLowerCase();
		if (ext !== "md") return { content: text, language: languageFromExtension(ext), fenced: false, eol };
		// A note that is exactly one fenced code block came from the notepad — unwrap it.
		const m = /^(```|~~~~?)([\w#+.-]*)[^\n]*\n([\s\S]*?)\n\1\s*$/.exec(text);
		if (m && !m[3].split("\n").some((l) => l.startsWith(m[1]))) {
			return { content: m[3], language: languageFromExtension(m[2]), fenced: true, eol };
		}
		return { content: text, language: "markdown", fenced: false, eol };
	}

	/** Create a folder and any missing parents. */
	private async ensureFolderPath(dir: string) {
		let cur = "";
		for (const part of dir.split("/").filter(Boolean)) {
			cur = cur ? `${cur}/${part}` : part;
			const existing = this.app.vault.getAbstractFileByPath(cur);
			if (existing instanceof TFolder) continue;
			if (existing) throw new Error(`${cur} is a file, not a folder`);
			await this.app.vault.createFolder(cur);
		}
	}

	private async ensureFolder(path: string) {
		const dir = path.split("/").slice(0, -1).join("/");
		if (dir) await this.ensureFolderPath(dir);
	}

	private folderChangeBusy = false;

	/**
	 * Point the notepad at a new notes folder, renaming the old folder in the vault when possible.
	 * Returns the folder path that is now in effect.
	 */
	async changeNotesFolder(raw: string): Promise<string> {
		const prev = normalizePath(this.settings.notesFolder || "Notepad");
		const next = normalizePath(
			raw
				.trim()
				.split("/")
				.map((p) => this.sanitizeName(p))
				.filter((p) => p && p !== "untitled")
				.join("/") || "Notepad"
		);
		if (next === prev || this.folderChangeBusy) return prev;
		this.folderChangeBusy = true;
		try {
			const vault = this.app.vault;
			const oldFolder = vault.getAbstractFileByPath(prev);
			const target = vault.getAbstractFileByPath(next);

			if (target && !(target instanceof TFolder)) {
				new Notice(`"${next}" is a file. Choose a different folder name.`);
				return prev;
			}
			if (oldFolder instanceof TFolder && !target && !next.startsWith(prev + "/")) {
				const parent = next.split("/").slice(0, -1).join("/");
				if (parent) await this.ensureFolderPath(parent);
				await this.app.fileManager.renameFile(oldFolder, next);
				for (const t of this.session.tabs) {
					if (t.filePath?.startsWith(prev + "/")) t.filePath = next + t.filePath.slice(prev.length);
				}
				new Notice(`Renamed folder "${prev}" to "${next}"`);
			} else if (oldFolder instanceof TFolder && target) {
				new Notice(`"${next}" already exists, so new saves go there. "${prev}" was left as it is.`);
			}

			this.settings.notesFolder = next;
			await this.saveSettings();
			for (const v of this.views()) {
				v.renderTabs();
				v.updateStatus(false);
				v.files?.scheduleRefresh();
			}
			return next;
		} catch (e) {
			new Notice(`Couldn't rename the folder: ${(e as Error).message}`);
			return prev;
		} finally {
			this.folderChangeBusy = false;
		}
	}

	async writeTab(tab: NotepadTab, path: string) {
		const { text, fenced } = this.serialize(tab, path);
		const existing = this.app.vault.getAbstractFileByPath(path);
		if (existing instanceof TFile) {
			await this.app.vault.modify(existing, text);
		} else if (existing) {
			throw new Error(`${path} is a folder`);
		} else {
			await this.ensureFolder(path);
			await this.app.vault.create(path, text);
		}
		tab.filePath = path;
		tab.fenced = fenced;
		tab.title = this.titleForPath(path);
	}

	/**
	 * Turn a non-Markdown file (.txt, .sh…) into an Obsidian note: writes <name>.md (code in a fenced block),
	 * points any tabs at the new note, and optionally moves the original to the trash.
	 */
	async convertToNote(file: TFile): Promise<string | null> {
		if (file.extension.toLowerCase() === "md") return file.path;
		const dir = file.parent && file.parent.path !== "/" ? file.parent.path + "/" : "";
		let target = normalizePath(`${dir}${file.basename}.md`);
		for (let n = 1; this.app.vault.getAbstractFileByPath(target); n++) target = normalizePath(`${dir}${file.basename} ${n}.md`);

		const choice = await choose(
			this.app,
			"Convert to Obsidian note",
			`Creates ${target}, which syncs and shows up in Obsidian on every device. What should happen to ${file.name}?`,
			[
				{ id: "cancel", label: "Cancel" },
				{ id: "keep", label: "Keep it" },
				{ id: "trash", label: "Move it to the trash", cta: true },
			]
		);
		if (!choice || choice === "cancel") return null;

		const text = await this.app.vault.read(file);
		const parsed = this.parseFile(file, text);
		// Prefer the language chosen in an open tab (a .txt full of SQL becomes a ```sql note).
		const linked = this.session.tabs.find((t) => t.filePath === file.path);
		const language = linked && linked.language !== "plaintext" ? linked.language : parsed.language;
		const temp = this.createTab({ content: parsed.content, language });
		const { text: noteText } = this.serialize(temp, target);
		await this.ensureFolder(target);
		await this.app.vault.create(target, noteText);

		for (const t of this.session.tabs) {
			if (t.filePath !== file.path) continue;
			t.filePath = target;
			t.title = this.titleForPath(target);
			t.fenced = this.serialize(t, target).fenced;
		}
		if (choice === "trash") await this.app.fileManager.trashFile(file);
		for (const v of this.views()) {
			v.renderTabs();
			v.updateStatus(false);
			v.files?.scheduleRefresh();
		}
		this.requestPersist();
		new Notice(`Converted to ${target}`);
		return target;
	}

	// ───────────────────────────── vault events ─────────────────────────────

	private refreshFilePanels() {
		for (const v of this.views()) v.files?.scheduleRefresh();
	}

	private async onFileModified(f: TAbstractFile) {
		this.refreshFilePanels();
		if (!(f instanceof TFile)) return;
		const tabs = this.session.tabs.filter((t) => t.filePath === f.path);
		if (!tabs.length) return;
		const view = this.views()[0];
		view?.flush();
		const text = await this.app.vault.read(f);
		for (const tab of tabs) {
			if (tab.dirty && !tab.follow) continue; // never clobber unsaved edits (follow mode always reloads)
			if (this.serialize(tab, f.path).text === text) continue; // our own write
			const parsed = this.parseFile(f, text);
			if (view) view.replaceTabContent(tab.id, parsed.content);
			else tab.content = parsed.content;
			tab.fenced = parsed.fenced;
		}
		this.requestPersist();
	}

	private onFileRenamed(f: TAbstractFile, oldPath: string) {
		this.refreshFilePanels();
		let changed = false;
		for (const tab of this.session.tabs) {
			if (tab.filePath === oldPath) {
				tab.filePath = f.path;
				tab.title = this.titleForPath(f.path);
				changed = true;
			}
		}
		if (!changed) return;
		for (const v of this.views()) {
			v.renderTabs();
			v.updateStatus(false);
		}
		this.requestPersist();
	}

	private onFileDeleted(f: TAbstractFile) {
		this.refreshFilePanels();
		let changed = false;
		for (const tab of this.session.tabs) {
			if (tab.filePath === f.path) {
				tab.filePath = null;
				tab.dirty = true; // content survives in the session; flag it as unsaved
				changed = true;
			}
		}
		if (!changed) return;
		for (const v of this.views()) {
			v.renderTabs();
			v.updateStatus(false);
		}
		this.requestPersist();
	}
}
