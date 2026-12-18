import { Component, ItemView, Keymap, MarkdownRenderer, Notice, Platform, Scope, TAbstractFile, TFile, WorkspaceLeaf, normalizePath } from "obsidian";
import { Compartment, EditorState, Extension, Prec } from "@codemirror/state";
import {
	EditorView,
	ViewUpdate,
	crosshairCursor,
	drawSelection,
	dropCursor,
	highlightActiveLine,
	highlightActiveLineGutter,
	highlightWhitespace,
	keymap,
	lineNumbers,
	rectangularSelection,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, foldService, indentOnInput, indentUnit } from "@codemirror/language";
import { closeSearchPanel, getSearchQuery, highlightSelectionMatches, openSearchPanel, search, searchKeymap, searchPanelOpen, setSearchQuery } from "@codemirror/search";
import { createSearchPanel, getLastSearchQuery } from "./search-panel";
import { autocompletion, closeBrackets, closeBracketsKeymap, completeAnyWord } from "@codemirror/autocomplete";
import { copyLineDown, selectAll } from "@codemirror/commands";
import { showMinimap } from "@replit/codemirror-minimap";
import { formatDialect, mysql, plsql, postgresql, sql } from "sql-formatter";
import {
	CaseOp,
	LineOp,
	applyCase,
	applyIndent,
	applyLineOp,
	applyTransform,
	base64Decode,
	base64Encode,
	formatJson,
	formatXml,
	minifyJson,
	minifyXml,
	urlDecode,
	urlEncode,
} from "./edit-tools";
import { STYLE_COUNT, clearSlot, clearStyle, jumpToStyled, styleCounts, styleToken, styleTokensExtension, styleTokensField } from "./style-tokens";
import {
	bookmarkMatchingLines,
	bookmarkedLines,
	bookmarkedText,
	bookmarksExtension,
	clearBookmarks,
	deleteLines,
	jumpToBookmark,
	toggleBookmarks,
} from "./bookmarks";
import { Chunk, Side, chunkStarts, computeChunks, diffField, jumpToChunk, setDiff } from "./compare";
import { FindAllPanel, buildRegExp } from "./find-all";

import type NotepadSidebarPlugin from "./main";
import type { NotepadTab } from "./main";
import { getLanguage, languageExtension } from "./languages";
import { notepadBaseTheme, notepadHighlighting } from "./theme";
import { COLOR_SCHEMES } from "./settings";
import { LanguageModal, OpenFileModal, askSavePath, choose, prompt } from "./modals";
import { FilesPanel } from "./files-panel";
import { appIcon, icon, newMenu, setCssVars } from "./ui";
import { appInternals, menuDom } from "./internals";
import { BottomInset } from "./bottom-inset";
import { IMAGE_EXTENSIONS, imageEventHandlers, inlineImagesExtension, refreshImages } from "./images";
import { nonMarkdownProblems } from "./compat";
import { appendToToday, buildDailyEntry, dailyNotesAvailable } from "./daily-note";

export const VIEW_TYPE_NOTEPAD = "notepad-sidebar-view";

/** Indentation-based folding so the fold gutter works for every language. */
const indentFolding = foldService.of((state, lineStart) => {
	const line = state.doc.lineAt(lineStart);
	if (!line.text.trim()) return null;
	const width = (s: string) => {
		let w = 0;
		for (const ch of s) {
			if (ch === " ") w++;
			else if (ch === "\t") w += state.tabSize;
			else break;
		}
		return w;
	};
	const base = width(line.text);
	let end = -1;
	const last = Math.min(state.doc.lines, line.number + 5000);
	for (let n = line.number + 1; n <= last; n++) {
		const l = state.doc.line(n);
		if (!l.text.trim()) continue;
		if (width(l.text) > base) end = l.to;
		else break;
	}
	return end > line.to ? { from: line.to, to: end } : null;
});

interface Pane {
	el: HTMLElement;
	headTitle: HTMLElement;
	editorHost: HTMLElement;
	previewEl: HTMLElement;
	previewComp: Component | null;
	editor: EditorView | null;
}

export class NotepadView extends ItemView {
	/** The focused pane (what the toolbar, status bar and commands act on) and, in split view, the other one. */
	private pane!: Pane;
	private other: Pane | null = null;
	private panesEl!: HTMLElement;
	private dividerEl!: HTMLElement;
	private splitBtn!: HTMLElement;

	/** Mobile only: keeps the notepad clear of the keyboard and Obsidian's drawer controls. */
	bottomInset: BottomInset | null = null;

	get editor(): EditorView | null {
		return this.pane?.editor ?? null;
	}
	/** The editor that has keyboard focus (either split pane), else the active one. */
	private focusedEditor(): EditorView | null {
		return [this.pane, this.other].find((p) => p?.editor?.hasFocus)?.editor ?? this.editor;
	}
	files!: FilesPanel;
	private states = new Map<string, EditorState>();
	private c = {
		lang: new Compartment(),
		lineNumbers: new Compartment(),
		fold: new Compartment(),
		wrap: new Compartment(),
		tabSize: new Compartment(),
		activeLine: new Compartment(),
		brackets: new Compartment(),
		closeBrackets: new Compartment(),
		whitespace: new Compartment(),
		readOnly: new Compartment(),
		complete: new Compartment(),
		minimap: new Compartment(),
		images: new Compartment(),
	};
	findAll!: FindAllPanel;
	private toolsBtn!: HTMLElement;
	private eolBtn!: HTMLElement;
	private followEl!: HTMLElement;
	private compareBar!: HTMLElement;
	private compareText!: HTMLElement;
	private compare: { on: boolean; chunks: readonly Chunk[]; timer: number | null } = { on: false, chunks: [], timer: null };
	private tabBarEl!: HTMLElement;
	private addTabEl!: HTMLElement;
	private tabEls = new Map<string, HTMLElement>();
	private lastScrolledTab: string | null = null;
	private bodyEl!: HTMLElement;
	private statusEl!: HTMLElement;
	private posEl!: HTMLElement;
	private countEl!: HTMLElement;
	private fileEl!: HTMLElement;
	private langBtn!: HTMLElement;
	private langLabel!: HTMLElement;
	private wrapBtn!: HTMLElement;
	private dirBtn!: HTMLElement;
	private modeSeg!: HTMLElement;
	private modeBtns!: { source: HTMLElement; reading: HTMLElement };
	private countTimer: number | null = null;
	private autosaveTimers = new Map<string, number>();
	private resizeObserver: ResizeObserver | null = null;
	private lastSaveRequest = 0;
	private suppressChange = false;

	constructor(leaf: WorkspaceLeaf, private plugin: NotepadSidebarPlugin) {
		super(leaf);
		this.navigation = false;
	}

	getViewType() {
		return VIEW_TYPE_NOTEPAD;
	}
	getDisplayText() {
		return "Notepad";
	}
	getIcon() {
		return appIcon();
	}

	private get session() {
		return this.plugin.session;
	}

	get activeTab(): NotepadTab {
		const s = this.session;
		if (!s.tabs.length) s.tabs.push(this.plugin.createTab());
		let tab = s.tabs.find((t) => t.id === s.activeTabId);
		if (!tab) {
			tab = s.tabs[0];
			s.activeTabId = tab.id;
		}
		return tab;
	}

	// ───────────────────────────── lifecycle ─────────────────────────────

	async onOpen() {
		const root = this.contentEl;
		root.empty();
		root.addClass("notepad-sidebar");
		// Styles first, so the editor measures with the final font on its first layout.
		this.applyStyleVars();

		this.buildToolbar(root);

		this.tabBarEl = root.createDiv({ cls: "np-tabbar" });
		this.addTabEl = this.tabBarEl.createDiv({ cls: "np-tab-add clickable-icon", attr: { "aria-label": "New tab" } });
		icon(this.addTabEl, "plus");
		this.addTabEl.addEventListener("click", () => this.newTab());
		this.registerDomEvent(this.tabBarEl, "wheel", (e: WheelEvent) => {
			if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
				this.tabBarEl.scrollLeft += e.deltaY;
				e.preventDefault();
			}
		});

		this.bodyEl = root.createDiv({ cls: "np-body" });
		this.panesEl = this.bodyEl.createDiv({ cls: "np-panes" });
		this.pane = this.createPane();
		this.dividerEl = this.panesEl.createDiv({ cls: "np-divider", attr: { "aria-label": "Drag to resize" } });
		this.registerDomEvent(this.dividerEl, "pointerdown", (e: PointerEvent) => this.startDividerDrag(e));
		this.files = new FilesPanel(this, this.plugin, this.bodyEl);
		this.findAll = new FindAllPanel(this, this.plugin, this.bodyEl);
		this.compareBar = this.bodyEl.createDiv({ cls: "np-compare-bar" });
		this.bodyEl.insertBefore(this.compareBar, this.panesEl);
		icon(this.compareBar.createSpan({ cls: "np-compare-icon" }), "git-compare", "columns");
		this.compareText = this.compareBar.createSpan({ cls: "np-compare-text" });
		const cmpBtn = (name: string, label: string, run: () => void) => {
			const b = this.compareBar.createDiv({ cls: "clickable-icon np-compare-btn", attr: { "aria-label": label } });
			icon(b, name);
			b.addEventListener("click", run);
		};
		cmpBtn("arrow-up", "Previous difference", () => this.jumpDiff(-1));
		cmpBtn("arrow-down", "Next difference", () => this.jumpDiff(1));
		cmpBtn("x", "Stop comparing", () => this.stopCompare());

		this.buildStatusBar(root);

		// Tabs render synchronously with the editor so they never trail behind it.
		this.renderTabs();
		const tab = this.activeTab;
		this.pane.editor = new EditorView({ state: this.createState(tab), parent: this.pane.editorHost });
		this.restoreScroll(this.pane.editor, tab);

		// Restore a split from the last session.
		const split = this.session.split;
		if (split && split.tabId !== tab.id && this.session.tabs.some((t) => t.id === split.tabId)) this.openOtherPane();
		else this.session.split = null;
		this.updatePaneChrome();

		this.registerKeys();
		this.applyChrome();
		this.applyMode();
		this.updateStatus(true);

		if (Platform.isMobile) {
			const inset = new BottomInset(this, root, this.app.workspace, () => this.focusedEditor());
			this.bottomInset = inset;
			// Like Obsidian's own editor toolbar: a button to put the keyboard away, shown while it's open.
			const hide = this.bodyEl.createEl("button", { cls: "np-hide-keyboard clickable-icon", attr: { "aria-label": "Hide keyboard" } });
			icon(hide, "keyboard-off", "chevron-down");
			// pointerdown + preventDefault keeps the tap from moving focus (and the keyboard) first.
			this.registerDomEvent(hide, "pointerdown", (e) => {
				e.preventDefault();
				inset.hideKeyboard();
			});
			inset.start();
		}

		// Inline images: re-resolve when an image file appears, moves or goes away.
		const onImageChange = (f: TAbstractFile) => {
			if (f instanceof TFile && IMAGE_EXTENSIONS.includes(f.extension.toLowerCase())) this.refreshInlineImages();
		};
		this.registerEvent(this.app.vault.on("create", onImageChange));
		this.registerEvent(this.app.vault.on("rename", onImageChange));
		this.registerEvent(this.app.vault.on("delete", onImageChange));

		this.resizeObserver = new ResizeObserver(() => this.onResize());
		this.resizeObserver.observe(this.bodyEl);
		this.resizeObserver.observe(this.toolbarEl);
		this.layoutToolbar();
	}

	async onClose() {
		this.flush();
		void this.plugin.persistNow();
		this.resizeObserver?.disconnect();
		for (const t of this.autosaveTimers.values()) window.clearTimeout(t);
		for (const p of [this.pane, this.other]) {
			if (!p) continue;
			p.previewComp?.unload();
			p.editor?.destroy();
			p.editor = null;
		}
	}

	onResize() {
		this.layoutToolbar();
		this.editor?.requestMeasure();
		this.other?.editor?.requestMeasure();
		const el = this.tabEls.get(this.activeTab.id);
		if (el) this.scrollTabIntoView(el);
	}

	/** Toolbar buttons that may move into the "More" menu when the sidebar is narrow (lowest priority first). */
	private collapsible: { el: HTMLElement; priority: number; title: string; icon: string; run: () => void }[] = [];
	private toolbarEl!: HTMLElement;
	private searchBtn!: HTMLElement;

	/** Toolbar search button: open the find bar, or close it (the query is kept for next time). */
	private toggleSearch() {
		if (!this.editor || this.isPreview()) return;
		if (searchPanelOpen(this.editor.state)) {
			closeSearchPanel(this.editor);
			this.editor.focus();
		} else {
			openSearchPanel(this.editor);
			// Reopen exactly as you left it (not re-seeded from the selected match).
			const last = getLastSearchQuery();
			if (last) this.editor.dispatch({ effects: setSearchQuery.of(last) });
		}
	}

	private syncSearchButton() {
		if (this.editor && this.searchBtn) this.searchBtn.toggleClass("is-active", searchPanelOpen(this.editor.state));
	}

	private buildToolbar(root: HTMLElement) {
		const bar = (this.toolbarEl = root.createDiv({ cls: "np-toolbar" }));
		const item = (name: string, label: string, title: string, run: () => void, priority: number, fallback?: string) => {
			const el = this.toolbarButton(bar, name, label, run, fallback);
			this.collapsible.push({ el, priority, title, icon: name, run });
			return el;
		};
		this.dirBtn = this.toolbarButton(bar, "folder-tree", "Notes directory", () => this.files.toggle(), "folder");
		bar.createDiv({ cls: "np-toolbar-sep" });
		this.toolbarButton(bar, "file-plus", "New tab (Ctrl/Cmd+N)", () => this.newTab());
		item("folder-open", "Open vault file (Ctrl/Cmd+O)", "Open vault file…", () => this.openFilePicker(), 7);
		this.toolbarButton(bar, "save", "Save (Ctrl/Cmd+S)", () => void this.saveTab(this.activeTab.id, false));
		item("download", "Download a copy", "Download a copy", () => this.download(), 3, "arrow-down");
		item("copy", "Copy all", "Copy all", () => void this.copyAll(), 4);
		item("link", "Copy reference (a link to this file for other notes)", "Copy reference", () => void this.copyReference(this.activeTab.id), 6);
		bar.createDiv({ cls: "np-toolbar-sep" });
		this.wrapBtn = item("wrap-text", "Word wrap", "Toggle word wrap", () => void this.toggleSetting("wordWrap"), 2);
		this.toolsBtn = item("wrench", "Tools: lines, case, format, highlight, bookmarks, compare…", "Tools…", () => this.showToolsMenu(), 8);
		this.splitBtn = item("rows-2", "Split view (Ctrl/Cmd+\\)", "Toggle split view", () => this.toggleSplit(), 5, "columns");
		this.searchBtn = item("search", "Find and replace (Ctrl/Cmd+F)", "Find and replace", () => this.toggleSearch(), 1);
		bar.createDiv({ cls: "np-toolbar-spacer" });

		this.modeSeg = bar.createDiv({ cls: "np-seg np-seg-icons", attr: { role: "group", "aria-label": "View mode" } });
		const source = this.modeSeg.createEl("button", { cls: "np-seg-btn", attr: { "aria-label": "Source (Ctrl/Cmd+E)" } });
		icon(source, "code", "file-code");
		const reading = this.modeSeg.createEl("button", { cls: "np-seg-btn", attr: { "aria-label": "Reading view (Ctrl/Cmd+E)" } });
		icon(reading, "book-open", "eye");
		source.addEventListener("click", () => this.setPreview(false));
		reading.addEventListener("click", () => this.setPreview(true));
		this.modeBtns = { source, reading };

		this.toolbarButton(bar, "more-horizontal", "More", (evt) => this.showMoreMenu(evt));
	}

	/** Hide low-priority buttons until the toolbar fits on one line; they reappear in the More menu. */
	private layoutToolbar() {
		const bar = this.toolbarEl;
		if (!bar || !bar.clientWidth) return;
		for (const c of this.collapsible) c.el.removeClass("is-collapsed");
		bar.querySelectorAll(".np-toolbar-sep").forEach((sep) => sep.removeClass("is-collapsed"));
		const order = [...this.collapsible].sort((a, b) => a.priority - b.priority);
		for (const c of order) {
			if (bar.scrollWidth <= bar.clientWidth + 1) break;
			c.el.addClass("is-collapsed");
		}
		// Drop separators that no longer separate anything.
		bar.querySelectorAll(".np-toolbar-sep").forEach((sep) => {
			let n = sep.nextElementSibling;
			let visible = false;
			while (n && !n.hasClass("np-toolbar-sep") && !n.hasClass("np-toolbar-spacer")) {
				if (!n.hasClass("is-collapsed")) visible = true;
				n = n.nextElementSibling;
			}
			sep.toggleClass("is-collapsed", !visible);
		});
	}

	private buildStatusBar(root: HTMLElement) {
		this.statusEl = root.createDiv({ cls: "np-statusbar" });
		this.posEl = this.statusEl.createSpan({ cls: "np-status-item" });
		this.countEl = this.statusEl.createSpan({ cls: "np-status-item" });
		this.langBtn = this.statusEl.createEl("button", { cls: "np-lang-btn", attr: { "aria-label": "Change syntax language" } });
		this.langLabel = this.langBtn.createSpan();
		icon(this.langBtn.createSpan({ cls: "np-lang-chevron" }), "chevrons-up-down", "chevron-down");
		this.langBtn.addEventListener("click", () =>
			new LanguageModal(this.app, this.activeTab.language, (id) => this.setLanguage(id)).open()
		);
		this.eolBtn = this.statusEl.createEl("button", { cls: "np-lang-btn np-eol-btn", attr: { "aria-label": "Line endings" } });
		this.eolBtn.addEventListener("click", (e) => this.showEolMenu(e));
		this.followEl = this.statusEl.createSpan({ cls: "np-follow-badge", attr: { "aria-label": "Following file changes. Click to stop." } });
		icon(this.followEl.createSpan(), "activity", "eye");
		this.followEl.createSpan({ text: "Following" });
		this.followEl.addEventListener("click", () => void this.toggleFollow(this.activeTab.id));
		this.fileEl = this.statusEl.createSpan({ cls: "np-status-item np-status-file" });
		this.registerDomEvent(this.posEl, "click", () => this.goToLine());
		this.posEl.setAttr("aria-label", "Go to line (Ctrl/Cmd+G)");
		this.registerDomEvent(this.fileEl, "click", () => {
			const p = this.activeTab.filePath;
			if (p) this.openLinkedFile(p);
		});
	}

	private toolbarButton(parent: HTMLElement, name: string, label: string, onClick: (evt: MouseEvent) => void, fallback?: string) {
		const b = parent.createDiv({ cls: "clickable-icon np-toolbar-btn", attr: { "aria-label": label } });
		icon(b, name, fallback);
		this.registerDomEvent(b, "click", onClick);
		return b;
	}

	private registerKeys() {
		const scope = new Scope(this.app.scope);
		scope.register(["Mod"], "s", () => (this.requestSave(false), false));
		scope.register(["Mod", "Shift"], "s", () => (this.requestSave(true), false));
		scope.register(["Mod"], "n", () => (this.newTab(), false));
		scope.register(["Mod"], "w", () => (this.closeTab(this.activeTab.id), false));
		scope.register(["Mod"], "o", () => (this.openFilePicker(), false));
		scope.register(["Mod"], "e", () => (this.togglePreview(), false));
		scope.register(["Mod"], "f", () => (this.editor && !this.isPreview() && openSearchPanel(this.editor), false));
		scope.register(["Mod"], "h", () => (this.editor && !this.isPreview() && openSearchPanel(this.editor), false));
		scope.register(["Mod"], "\\", () => (this.toggleSplit(), false));
		scope.register(["Mod"], "g", () => (this.goToLine(), false));
		scope.register(["Mod", "Shift"], "f", () => (this.openFindAll(), false));
		scope.register(["Mod"], "F2", () => (this.withEditor((v) => toggleBookmarks(v)), false));
		scope.register([], "F2", () => (this.withEditor((v) => jumpToBookmark(v, 1)), false));
		scope.register(["Shift"], "F2", () => (this.withEditor((v) => jumpToBookmark(v, -1)), false));
		scope.register(["Ctrl"], "Tab", () => (this.cycleTab(1), false));
		scope.register(["Ctrl", "Shift"], "Tab", () => (this.cycleTab(-1), false));
		scope.register([], "Escape", () => {
			if (this.files.isOpen) {
				this.files.close();
				return false;
			}
			if (this.findAll?.isOpen) {
				this.findAll.close();
				return false;
			}
			return true;
		});
		this.scope = scope;
	}

	// ───────────────────────────── editor state ─────────────────────────────

	private tabSizeExt(): Extension {
		const s = this.plugin.settings;
		return [EditorState.tabSize.of(s.tabSize), indentUnit.of(s.indentWithTabs ? "\t" : " ".repeat(s.tabSize))];
	}

	private settingExtensions(tab: NotepadTab) {
		const s = this.plugin.settings;
		return {
			lang: languageExtension(tab.language),
			lineNumbers: s.showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : [],
			fold: s.showFoldGutter ? foldGutter({ openText: "▾", closedText: "▸" }) : [],
			wrap: s.wordWrap ? EditorView.lineWrapping : [],
			tabSize: this.tabSizeExt(),
			activeLine: s.highlightActiveLine ? highlightActiveLine() : [],
			brackets: s.bracketMatching ? bracketMatching() : [],
			closeBrackets: s.autoCloseBrackets ? closeBrackets() : [],
			whitespace: s.showWhitespace ? highlightWhitespace() : [],
			readOnly: tab.follow ? [EditorState.readOnly.of(true)] : [],
			complete: autocompletion({ override: [completeAnyWord], activateOnTyping: s.wordCompletion, icons: false, maxRenderedOptions: 30 }),
			minimap: s.showMinimap
				? showMinimap.compute(["doc"], () => ({
						create: () => ({ dom: createDiv() }),
						displayText: "blocks" as const,
						showOverlay: "mouse-over" as const,
				  }))
				: [],
			images: s.inlineImages ? inlineImagesExtension(this.app, () => tab.filePath ?? "") : [],
		};
	}

	private createState(tab: NotepadTab): EditorState {
		const x = this.settingExtensions(tab);
		const pos = Math.max(0, Math.min(tab.cursor ?? 0, tab.content.length));
		return EditorState.create({
			doc: tab.content,
			selection: { anchor: pos },
			extensions: [
				this.c.lineNumbers.of(x.lineNumbers),
				this.c.fold.of(x.fold),
				indentFolding,
				history(),
				drawSelection(),
				dropCursor(),
				rectangularSelection(),
				crosshairCursor(),
				EditorState.allowMultipleSelections.of(true),
				indentOnInput(),
				this.c.brackets.of(x.brackets),
				this.c.closeBrackets.of(x.closeBrackets),
				this.c.activeLine.of(x.activeLine),
				this.c.wrap.of(x.wrap),
				this.c.tabSize.of(x.tabSize),
				this.c.whitespace.of(x.whitespace),
				this.c.lang.of(x.lang),
				this.c.readOnly.of(x.readOnly),
				this.c.complete.of(x.complete),
				this.c.minimap.of(x.minimap),
				this.c.images.of(x.images),
				imageEventHandlers(this.app, () => tab.filePath ?? "", (e) => new Notice(`Couldn't save the image: ${e instanceof Error ? e.message : String(e)}`)),
				styleTokensExtension(tab.styleTokens),
				bookmarksExtension(tab.bookmarks),
				diffField,
				highlightSelectionMatches(),
				search({ top: true, createPanel: createSearchPanel }),
				notepadHighlighting,
				notepadBaseTheme,
				EditorView.contentAttributes.of({ spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
				Prec.highest(
					keymap.of([
						{ key: "Mod-s", run: () => (this.requestSave(false), true) },
						{ key: "Mod-Shift-s", run: () => (this.requestSave(true), true) },
					])
				),
				// Notepad++ shortcuts (editor only)
				Prec.high(
					keymap.of([
						{ key: "Mod-d", run: copyLineDown },
						{ key: "Mod-j", run: (v) => applyLineOp(v, "join") },
						{ key: "Mod-u", run: (v) => applyCase(v, "lower") },
						{ key: "Mod-Shift-u", run: (v) => applyCase(v, "upper") },
						{ key: "Shift-Alt-f", run: () => (this.formatDocument(false), true) },
						...Array.from({ length: STYLE_COUNT }, (_, i) => ({ key: `Alt-${i + 1}`, run: (v: EditorView) => styleToken(v, i) })),
						{ key: "Alt-0", run: (v) => clearStyle(v, true) },
					])
				),
				keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
				EditorView.updateListener.of((u) => this.onEditorUpdate(u)),
				EditorView.domEventHandlers({
					contextmenu: (e) => {
						e.preventDefault();
						this.showEditorMenu(e);
						return true;
					},
				}),
			],
		});
	}

	private reconfigure() {
		this.reconfigurePane(this.pane, this.activeTab);
		const st = this.splitTab;
		if (this.other && st) this.reconfigurePane(this.other, st);
	}

	private refreshInlineImages() {
		for (const p of [this.pane, this.other]) p?.editor?.dispatch({ effects: refreshImages.of(null) });
	}

	private reconfigurePane(pane: Pane, tab: NotepadTab) {
		if (!pane.editor) return;
		const x = this.settingExtensions(tab);
		pane.editor.dispatch({
			effects: (Object.keys(this.c) as (keyof typeof this.c)[]).map((k) => this.c[k].reconfigure(x[k])),
		});
	}

	private onEditorUpdate(u: ViewUpdate) {
		if (u.docChanged && this.compare.on) this.scheduleCompare();
		if (u.view !== this.editor) {
			// Programmatic change in the unfocused pane (e.g. reloaded from disk).
			const st = this.splitTab;
			if (u.docChanged && !this.suppressChange && st && u.view === this.other?.editor) {
				st.dirty = true;
				this.renderTabs();
				this.plugin.requestPersist();
			}
			return;
		}
		if (u.docChanged && !this.suppressChange) {
			const tab = this.activeTab;
			if (!tab.dirty) {
				tab.dirty = true;
				this.renderTabs();
			}
			this.plugin.requestPersist();
			if (this.plugin.settings.autoSaveLinked && tab.filePath) this.scheduleAutosave(tab.id);
		}
		if (u.docChanged || u.selectionSet) this.updateStatus(u.docChanged);
		this.syncSearchButton();
	}

	flush() {
		this.flushPane(this.pane, this.session.activeTabId);
		if (this.other) this.flushPane(this.other, this.session.split?.tabId ?? null);
	}

	private flushPane(pane: Pane | null, tabId: string | null) {
		const ed = pane?.editor;
		if (!ed || !tabId) return;
		const tab = this.session.tabs.find((t) => t.id === tabId);
		if (!tab) return;
		tab.content = ed.state.doc.toString();
		tab.cursor = ed.state.selection.main.head;
		tab.styleTokens = ed.state.field(styleTokensField, false);
		tab.bookmarks = bookmarkedLines(ed.state);
		if (!pane?.el.hasClass("is-preview")) tab.scrollTop = ed.scrollDOM.scrollTop;
		this.states.set(tab.id, ed.state);
	}

	private loadActiveIntoEditor() {
		if (!this.editor) return;
		const tab = this.activeTab;
		const st = this.states.get(tab.id) ?? this.createState(tab);
		this.editor.setState(st);
		this.reconfigurePane(this.pane, tab);
		this.syncSearchButton();
		this.restoreScroll(this.editor, tab);
	}

	private restoreScroll(ed: EditorView, tab: NotepadTab) {
		const top = tab.scrollTop || 0;
		if (!top) return;
		ed.requestMeasure({
			key: "np-restore-scroll",
			read: () => null,
			write: (_m, view) => {
				view.scrollDOM.scrollTop = top;
			},
		});
	}

	private applyStyleVars() {
		const s = this.plugin.settings;
		const root = this.contentEl;
		for (const k of Object.keys(COLOR_SCHEMES)) root.removeClass(`np-scheme-${k}`);
		root.addClass(`np-scheme-${s.colorScheme}`);
		setCssVars(root, {
			"--np-font-family": s.fontFamily || "var(--font-monospace)",
			"--np-font-size": `${s.fontSize}px`,
			"--np-line-height": String(s.lineHeight),
		});
	}

	private applyChrome() {
		const s = this.plugin.settings;
		this.statusEl?.toggleClass("is-hidden", !s.showStatusBar);
		this.wrapBtn?.toggleClass("is-active", s.wordWrap);
	}

	applySettings() {
		this.applyStyleVars();
		this.applyChrome();
		this.reconfigure();
		this.editor?.requestMeasure();
		this.other?.editor?.requestMeasure();
		this.updatePaneChrome();
	}

	private async toggleSetting(key: "wordWrap" | "showLineNumbers" | "showWhitespace" | "wordCompletion" | "showMinimap") {
		this.plugin.settings[key] = !this.plugin.settings[key];
		await this.plugin.saveSettings();
	}

	// ───────────────────────────── source / reading ─────────────────────────────

	private canPreview(tab: NotepadTab) {
		return tab.language === "markdown";
	}

	isPreview() {
		const tab = this.activeTab;
		return !!tab.preview && this.canPreview(tab);
	}

	private applyMode() {
		const tab = this.activeTab;
		const preview = this.isPreview();
		const segWasHidden = this.modeSeg.hasClass("is-hidden");
		this.modeSeg.toggleClass("is-hidden", !this.canPreview(tab));
		if (segWasHidden === this.canPreview(tab)) this.layoutToolbar();
		this.modeBtns.source.toggleClass("is-active", !preview);
		this.modeBtns.reading.toggleClass("is-active", preview);
		this.applyPaneMode(this.pane, tab);
	}

	private applyPaneMode(pane: Pane, tab: NotepadTab) {
		const preview = !!tab.preview && this.canPreview(tab);
		pane.el.toggleClass("is-preview", preview);
		if (preview) {
			void this.renderPreview(pane, tab);
		} else {
			pane.previewComp?.unload();
			pane.previewComp = null;
			pane.previewEl.empty();
			pane.editor?.requestMeasure();
		}
	}

	private async renderPreview(pane: Pane, tab: NotepadTab) {
		pane.previewComp?.unload();
		const comp = new Component();
		comp.load();
		pane.previewComp = comp;
		pane.previewEl.empty();
		const inner = pane.previewEl.createDiv({ cls: "markdown-preview-view markdown-rendered np-preview-inner" });
		if (!tab.content.trim()) {
			inner.createDiv({ cls: "np-preview-empty", text: "Nothing to preview yet. Switch to source to start writing." });
			return;
		}
		await MarkdownRenderer.render(this.app, tab.content, inner, tab.filePath ?? "", comp);
	}

	setPreview(on: boolean) {
		const tab = this.activeTab;
		if (!this.canPreview(tab)) return;
		this.flush();
		tab.preview = on;
		this.applyMode();
		this.plugin.requestPersist();
		if (!on) this.editor?.focus();
	}

	togglePreview() {
		this.setPreview(!this.isPreview());
	}

	// ───────────────────────────── tabs ─────────────────────────────

	private createTabEl(id: string): HTMLElement {
		const el = createDiv({ cls: "np-tab", attr: { "data-tooltip-position": "bottom" } });
		el.draggable = !Platform.isMobile;
		el.createSpan({ cls: "np-tab-dirty" });
		el.createSpan({ cls: "np-tab-title" });
		const close = el.createSpan({ cls: "np-tab-close", attr: { "aria-label": "Close" } });
		icon(close, "x");

		el.addEventListener("click", (e) => {
			if ((e.target as HTMLElement).closest(".np-tab-close")) {
				e.stopPropagation();
				void this.closeTab(id);
			} else if (e.altKey) this.showInOtherPane(id);
			else this.switchTab(id);
		});
		el.addEventListener("auxclick", (e) => {
			if (e.button === 1) {
				e.preventDefault();
				void this.closeTab(id);
			}
		});
		el.addEventListener("dblclick", (e) => {
			if (!(e.target as HTMLElement).closest(".np-tab-close")) void this.renameTab(id);
		});
		el.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.showTabMenu(e, id);
		});
		el.addEventListener("dragstart", (e) => {
			e.dataTransfer?.setData("text/np-tab", id);
			el.addClass("is-dragging");
		});
		el.addEventListener("dragend", () => el.removeClass("is-dragging"));
		el.addEventListener("dragover", (e) => {
			if (e.dataTransfer?.types.includes("text/np-tab")) {
				e.preventDefault();
				el.addClass("is-drop-target");
			}
		});
		el.addEventListener("dragleave", () => el.removeClass("is-drop-target"));
		el.addEventListener("drop", (e) => {
			el.removeClass("is-drop-target");
			const from = e.dataTransfer?.getData("text/np-tab");
			if (!from || from === id) return;
			e.preventDefault();
			this.moveTab(from, id);
		});
		return el;
	}

	/** Incremental: reuses tab elements and only touches what changed. */
	renderTabs() {
		if (!this.tabBarEl) return;
		const activeId = this.activeTab.id;
		const seen = new Set<string>();
		let prev: Element | null = null;

		for (const tab of this.session.tabs) {
			seen.add(tab.id);
			let el = this.tabEls.get(tab.id);
			if (!el) {
				el = this.createTabEl(tab.id);
				this.tabEls.set(tab.id, el);
			}
			el.toggleClass("is-active", tab.id === activeId);
			el.toggleClass("is-in-other", !!this.other && tab.id === this.session.split?.tabId);
			el.toggleClass("is-dirty", tab.dirty);
			el.toggleClass("is-linked", !!tab.filePath);
			const title = el.querySelector(".np-tab-title") as HTMLElement;
			if (title.textContent !== tab.title) title.setText(tab.title);
			const label = tab.filePath ?? "Not saved to a file yet (kept in the notepad session)";
			if (el.getAttribute("aria-label") !== label) el.setAttribute("aria-label", label);

			const expectedAfter: Element | null = prev ? prev.nextElementSibling : this.tabBarEl.firstElementChild;
			if (expectedAfter !== el) this.tabBarEl.insertBefore(el, prev ? prev.nextSibling : this.tabBarEl.firstChild);
			prev = el;
		}
		for (const [id, el] of this.tabEls) {
			if (!seen.has(id)) {
				el.remove();
				this.tabEls.delete(id);
			}
		}
		if (this.addTabEl.previousElementSibling !== prev || this.addTabEl.nextElementSibling) this.tabBarEl.appendChild(this.addTabEl);

		this.updatePaneChrome();
		if (activeId !== this.lastScrolledTab) {
			this.lastScrolledTab = activeId;
			const el = this.tabEls.get(activeId);
			if (el) window.requestAnimationFrame(() => this.scrollTabIntoView(el));
		}
	}

	/** Scroll only the tab strip — never the sidebar around it. */
	private scrollTabIntoView(el: HTMLElement) {
		const bar = this.tabBarEl;
		if (!bar.clientWidth) return;
		const left = el.offsetLeft;
		const right = left + el.offsetWidth;
		if (left < bar.scrollLeft) bar.scrollLeft = Math.max(0, left - 8);
		else if (right > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = right - bar.clientWidth + 8;
	}

	private moveTab(fromId: string, beforeId: string) {
		const tabs = this.session.tabs;
		const from = tabs.findIndex((t) => t.id === fromId);
		if (from < 0) return;
		const [moved] = tabs.splice(from, 1);
		const to = tabs.findIndex((t) => t.id === beforeId);
		tabs.splice(to < 0 ? tabs.length : to, 0, moved);
		this.renderTabs();
		this.plugin.requestPersist();
	}

	private afterActiveChange() {
		this.loadActiveIntoEditor();
		this.scheduleCompare();
		this.renderTabs();
		this.applyMode();
		this.updateStatus(true);
		this.plugin.requestPersist();
	}

	switchTab(id: string) {
		if (id === this.session.activeTabId) {
			if (!this.isPreview()) this.editor?.focus();
			return;
		}
		if (!this.session.tabs.some((t) => t.id === id)) return;
		if (this.other && id === this.session.split?.tabId) {
			this.focusPane(this.other);
			if (!this.isPreview()) this.editor?.focus();
			return;
		}
		this.flush();
		this.session.activeTabId = id;
		this.afterActiveChange();
		if (!this.isPreview()) this.editor?.focus();
	}

	cycleTab(dir: 1 | -1) {
		const tabs = this.session.tabs;
		const i = tabs.findIndex((t) => t.id === this.activeTab.id);
		this.switchTab(tabs[(i + dir + tabs.length) % tabs.length].id);
	}

	newTab(init?: Partial<NotepadTab>) {
		this.flush();
		const tab = this.plugin.createTab(init);
		this.session.tabs.push(tab);
		this.session.activeTabId = tab.id;
		this.afterActiveChange();
		if (!this.isPreview()) this.editor?.focus();
		return tab;
	}

	async closeTab(id: string) {
		this.flush();
		const tabs = this.session.tabs;
		const tab = tabs.find((t) => t.id === id);
		if (!tab) return;

		if (tab.dirty && this.plugin.settings.confirmCloseUnsaved && tab.content.trim().length) {
			const choice = await choose(this.app, "Close tab?", `"${tab.title}" has changes that aren't saved to a file.`, [
				{ id: "cancel", label: "Cancel" },
				{ id: "discard", label: "Don't save", warning: true },
				{ id: "save", label: "Save", cta: true },
			]);
			if (!choice || choice === "cancel") return;
			if (choice === "save" && !(await this.saveTab(id, false))) return;
		}

		const wasActive = id === this.session.activeTabId;
		const at = tabs.findIndex((t) => t.id === id);
		if (at < 0) return;
		tabs.splice(at, 1);
		this.states.delete(id);
		const timer = this.autosaveTimers.get(id);
		if (timer) window.clearTimeout(timer);

		if (!tabs.length) tabs.push(this.plugin.createTab());
		const split = this.other ? this.session.split : null;
		if (split && id === split.tabId) {
			// The other pane's tab was closed: show another tab there, or close the split.
			const repl = tabs.find((t) => t.id !== this.session.activeTabId);
			if (repl) {
				split.tabId = repl.id;
				this.loadOtherPane();
			} else this.closeOtherPane();
		}
		if (wasActive || !tabs.some((t) => t.id === this.session.activeTabId)) {
			const otherId = this.other ? this.session.split?.tabId : null;
			const candidates = tabs.filter((t) => t.id !== otherId);
			if (candidates.length) {
				this.session.activeTabId = candidates[Math.min(at, candidates.length - 1)].id;
			} else {
				// Only the other pane's tab is left: un-split and show it here.
				this.session.activeTabId = otherId!;
				this.closeOtherPane();
			}
			this.afterActiveChange();
		} else {
			this.renderTabs();
			this.updatePaneChrome();
			this.plugin.requestPersist();
		}
	}

	async closeOthers(keepId: string) {
		for (const t of [...this.session.tabs]) if (t.id !== keepId) await this.closeTab(t.id);
	}

	async renameTab(id: string) {
		const tab = this.session.tabs.find((t) => t.id === id);
		if (!tab) return;
		const name = await prompt(this.app, {
			heading: "Rename tab",
			label: "Name",
			value: tab.title,
			cta: "Rename",
			description: tab.filePath ? `This also renames ${tab.filePath}.` : undefined,
		});
		if (!name || name === tab.title) return;
		if (tab.filePath) {
			const file = this.app.vault.getAbstractFileByPath(tab.filePath);
			if (file instanceof TFile) {
				const clean = this.plugin.sanitizeName(name.replace(new RegExp(`\\.${file.extension}$`), ""));
				const target = normalizePath(`${file.parent?.path ?? ""}/${clean}.${file.extension}`);
				if (this.app.vault.getAbstractFileByPath(target)) {
					new Notice(`${target} already exists`);
					return;
				}
				await this.app.fileManager.renameFile(file, target);
				return;
			}
		}
		tab.title = name;
		this.renderTabs();
		this.plugin.requestPersist();
	}

	private setLanguage(id: string) {
		const tab = this.activeTab;
		const next = getLanguage(id).id;
		if (next === tab.language) return;
		tab.language = next;
		this.editor?.dispatch({ effects: this.c.lang.reconfigure(languageExtension(tab.language)) });
		if (tab.filePath) {
			tab.dirty = true;
			this.renderTabs();
		}
		this.applyMode();
		this.updateStatus(false);
		this.plugin.requestPersist();
	}

	onFilesPanelToggled(open: boolean) {
		this.dirBtn.toggleClass("is-active", open);
		if (open && this.findAll?.isOpen) this.findAll.close();
		if (!open && !this.isPreview()) this.editor?.focus();
	}

	// ───────────────────────────── save / copy / download ─────────────────────────────

	private requestSave(saveAs: boolean) {
		const now = Date.now();
		if (now - this.lastSaveRequest < 400) return; // Scope + CM keymap may both fire
		this.lastSaveRequest = now;
		void this.saveTab(this.activeTab.id, saveAs);
	}

	async saveTab(id: string, saveAs: boolean): Promise<boolean> {
		this.flush();
		const tab = this.session.tabs.find((t) => t.id === id);
		if (!tab) return false;

		let path = tab.filePath;
		const firstSave = !path;
		if (saveAs || !path) {
			const suggested = tab.filePath ?? this.plugin.defaultPathFor(tab);
			const slash = suggested.lastIndexOf("/");
			const file = suggested.slice(slash + 1);
			const picked = await askSavePath(this.app, {
				heading: saveAs ? "Save as" : `Save "${tab.title}"`,
				name: file.replace(/\.[A-Za-z0-9]+$/, ""),
				folder: slash >= 0 ? suggested.slice(0, slash) : "",
				defaultFormat: suggested.toLowerCase().endsWith(".md") ? "markdown" : "native",
				language: getLanguage(tab.language),
				currentPath: tab.filePath,
				sanitize: (s) => this.plugin.sanitizeName(s),
				showFormatTips: this.plugin.settings.showFormatTips,
			});
			if (!picked) return false;
			path = picked;
		}

		try {
			await this.plugin.writeTab(tab, path);
		} catch (e) {
			new Notice(`Couldn't save: ${(e as Error).message}`);
			return false;
		}
		tab.dirty = false;
		this.renderTabs();
		this.updateStatus(false);
		this.plugin.requestPersist();
		this.files.scheduleRefresh();
		if (firstSave || saveAs) {
			const problems = !path.toLowerCase().endsWith(".md") && this.plugin.settings.showFormatTips ? nonMarkdownProblems(this.app) : [];
			if (problems.length)
				new Notice(
					`Saved to ${path}.\nHeads up: non-Markdown files are ${problems.join(" and ")} here. ` +
						"See Settings → Notepad Sidebar → Non-Markdown files.",
					10000
				);
			else new Notice(`Saved to ${path}`);
		}
		return true;
	}

	private downloadName(tab: NotepadTab): string {
		const lang = getLanguage(tab.language);
		if (tab.filePath && !tab.fenced) return tab.filePath.split("/").pop()!;
		const base = this.plugin.sanitizeName(tab.title.replace(/\.[A-Za-z0-9]+$/, ""));
		return `${base}.${lang.ext[0] || "txt"}`;
	}

	private download() {
		this.flush();
		const tab = this.activeTab;
		const name = this.downloadName(tab);
		if (Platform.isMobile) {
			new Notice("Downloads aren't available on mobile. Use Save to write it to your vault instead.");
			return;
		}
		const url = URL.createObjectURL(new Blob([tab.content], { type: "text/plain;charset=utf-8" }));
		const a = activeDocument.body.createEl("a", { attr: { href: url, download: name } });
		a.click();
		a.remove();
		window.setTimeout(() => URL.revokeObjectURL(url), 2000);
		new Notice(`Downloading ${name}`);
	}

	private async copyAll() {
		this.flush();
		const tab = this.activeTab;
		await navigator.clipboard.writeText(tab.content);
		new Notice(`Copied ${tab.title}`);
	}

	private async convertTabToNote(id: string) {
		this.flush();
		const tab = this.session.tabs.find((t) => t.id === id);
		const file = tab?.filePath ? this.app.vault.getAbstractFileByPath(tab.filePath) : null;
		if (tab?.dirty && tab.filePath) await this.saveTab(id, false);
		if (file instanceof TFile) await this.plugin.convertToNote(file);
	}

	private hasSelection(): boolean {
		return !!this.editor && !this.isPreview() && this.editor.state.selection.ranges.some((r) => !r.empty);
	}

	/**
	 * Append the tab (or, for the active tab, the selected text) to today's daily note, creating the note from
	 * the user's daily-note template if it doesn't exist yet.
	 */
	async appendToDailyNote(id: string) {
		this.flush();
		const tab = this.session.tabs.find((t) => t.id === id);
		if (!tab) return;
		if (!dailyNotesAvailable()) {
			new Notice("Turn on the Daily notes core plugin (Settings → Core plugins) or Periodic Notes to use this.", 8000);
			return;
		}
		let text = tab.content;
		if (id === this.activeTab.id && this.editor && this.hasSelection()) {
			const st = this.editor.state;
			text = st.selection.ranges
				.filter((r) => !r.empty)
				.map((r) => st.sliceDoc(r.from, r.to))
				.join("\n");
		}
		if (!text.trim()) {
			new Notice("Nothing to append: the tab is empty.");
			return;
		}
		const s = this.plugin.settings;
		const file = tab.filePath ? this.app.vault.getAbstractFileByPath(tab.filePath) : null;
		const lang = getLanguage(tab.language);
		try {
			const note = await appendToToday(
				this.app,
				buildDailyEntry({
					text,
					fence: lang.id === "plaintext" ? "" : lang.fence || lang.id,
					title: tab.title,
					link: file instanceof TFile ? this.app.fileManager.generateMarkdownLink(file, "") : null,
					addHeader: s.dailyAddHeader,
					timeFormat: s.dailyTimeFormat,
				}),
				s.dailyHeading
			);
			new Notice(`Appended to ${note.basename}`);
			if (s.dailyOpenAfter) await this.app.workspace.getLeaf(false).openFile(note);
		} catch (e) {
			new Notice(`Couldn't append to the daily note: ${(e as Error).message}`);
		}
	}

	/** Open the tab's file outside the notepad, in Obsidian (notes) or the system app (other files). */
	private openLinkedFile(path: string) {
		const f = this.app.vault.getAbstractFileByPath(path);
		if (f instanceof TFile) void this.plugin.router.open(f, "obsidian");
	}

	/** Copy an Obsidian link to the tab's file, using the vault's link format. */
	async copyReference(id: string) {
		this.flush();
		const tab = this.session.tabs.find((t) => t.id === id);
		if (!tab) return;
		if (!tab.filePath) {
			const choice = await choose(
				this.app,
				"Save before linking?",
				`"${tab.title}" isn't saved to a file yet. Save it so other notes can link to it.`,
				[
					{ id: "cancel", label: "Cancel" },
					{ id: "save", label: "Save and copy link", cta: true },
				]
			);
			if (choice !== "save" || !(await this.saveTab(id, false))) return;
		}
		const file = tab.filePath ? this.app.vault.getAbstractFileByPath(tab.filePath) : null;
		if (!(file instanceof TFile)) {
			new Notice("Couldn't find the file for this tab.");
			return;
		}
		const link = this.app.fileManager.generateMarkdownLink(file, "");
		await navigator.clipboard.writeText(link);
		new Notice(`Copied ${link}`);
	}

	private scheduleAutosave(id: string) {
		const prev = this.autosaveTimers.get(id);
		if (prev) window.clearTimeout(prev);
		this.autosaveTimers.set(
			id,
			window.setTimeout(async () => {
				this.autosaveTimers.delete(id);
				const tab = this.session.tabs.find((t) => t.id === id);
				if (!tab?.filePath || !tab.dirty) return;
				if (id === this.session.activeTabId) this.flush();
				try {
					await this.plugin.writeTab(tab, tab.filePath);
					tab.dirty = false;
					this.renderTabs();
					this.updateStatus(false);
					this.plugin.requestPersist();
				} catch (e) {
					console.error("Notepad autosave failed", e);
				}
			}, 1000)
		);
	}

	openFilePicker() {
		new OpenFileModal(this.app, (f) => void this.openFile(f)).open();
	}

	async openFile(file: TFile) {
		const existing = this.session.tabs.find((t) => t.filePath === file.path);
		if (existing) {
			this.switchTab(existing.id);
			return;
		}
		const text = await this.app.vault.read(file);
		const parsed = this.plugin.parseFile(file, text);
		this.newTab({
			title: this.plugin.titleForPath(file.path),
			content: parsed.content,
			language: parsed.language,
			fenced: parsed.fenced,
			eol: parsed.eol,
			filePath: file.path,
			dirty: false,
		});
	}

	replaceTabContent(id: string, content: string) {
		const tab = this.session.tabs.find((t) => t.id === id);
		if (!tab) return;
		const pane = id === this.session.activeTabId ? this.pane : this.other && id === this.session.split?.tabId ? this.other : null;
		if (pane?.editor) {
			const ed = pane.editor;
			if (ed.state.doc.toString() === content) return;
			const head = Math.min(ed.state.selection.main.head, content.length);
			this.suppressChange = true;
			const end = tab.follow;
			ed.dispatch({
				changes: { from: 0, to: ed.state.doc.length, insert: content },
				selection: { anchor: end ? content.length : head },
				effects: end ? EditorView.scrollIntoView(content.length, { y: "end" }) : [],
			});
			this.suppressChange = false;
			this.flush();
			if (pane.el.hasClass("is-preview")) void this.renderPreview(pane, tab);
		} else {
			tab.content = content;
			if (tab.follow) {
				tab.cursor = content.length;
				tab.scrollTop = 1e9;
			}
			this.states.delete(id);
		}
		tab.dirty = false;
		this.renderTabs();
		this.updateStatus(true);
	}

	// ───────────────────────────── menus ─────────────────────────────

	private showMoreMenu(evt: MouseEvent) {
		const tab = this.activeTab;
		const s = this.plugin.settings;
		const m = newMenu();
		for (const c of [...this.collapsible].sort((a, b) => b.priority - a.priority)) {
			if (!c.el.hasClass("is-collapsed")) continue;
			m.addItem((i) => i.setSection("toolbar").setTitle(c.title).setIcon(c.icon).onClick(() => c.run()));
		}
		m.addItem((i) => i.setSection("file").setTitle("Save as…").setIcon("save").onClick(() => this.saveTab(tab.id, true)));
		m.addItem((i) => i.setSection("file").setTitle("Rename tab…").setIcon("pencil").onClick(() => this.renameTab(tab.id)));
		m.addItem((i) => i.setSection("file").setTitle("Duplicate tab").setIcon("copy-plus").onClick(() => this.duplicateTab(tab.id)));
		m.addItem((i) =>
			i
				.setSection("file")
				.setTitle(this.hasSelection() ? "Append selection to today's daily note" : "Append to today's daily note")
				.setIcon("calendar-plus")
				.onClick(() => this.appendToDailyNote(tab.id))
		);
		if (tab.filePath)
			m.addItem((i) =>
				i.setSection("file").setTitle(tab.filePath!.endsWith(".md") ? "Open in Obsidian" : "Open in default app").setIcon("external-link").onClick(() => this.openLinkedFile(tab.filePath!))
			);
		m.addItem((i) => i.setSection("view").setTitle("Line numbers").setIcon("list-ordered").setChecked(s.showLineNumbers).onClick(() => this.toggleSetting("showLineNumbers")));
		m.addItem((i) => i.setSection("view").setTitle("Word wrap").setIcon("wrap-text").setChecked(s.wordWrap).onClick(() => this.toggleSetting("wordWrap")));
		m.addItem((i) => i.setSection("split").setTitle("Split view").setIcon("rows-2").setChecked(!!this.other).onClick(() => this.toggleSplit()));
		m.addItem((i) =>
			i
				.setSection("split")
				.setTitle("Split side by side")
				.setIcon("columns")
				.setChecked(this.session.splitDirection === "horizontal")
				.onClick(() => this.setSplitDirection(this.session.splitDirection === "horizontal" ? "vertical" : "horizontal"))
		);
		m.addItem((i) => i.setSection("view").setTitle("Show whitespace").setIcon("pilcrow").setChecked(s.showWhitespace).onClick(() => this.toggleSetting("showWhitespace")));
		m.addItem((i) => i.setSection("close").setTitle("Close tab").setIcon("x").onClick(() => this.closeTab(tab.id)));
		m.addItem((i) => i.setSection("close").setTitle("Close other tabs").setIcon("x-circle").onClick(() => this.closeOthers(tab.id)));
		m.addItem((i) =>
			i.setSection("settings").setTitle("Notepad settings").setIcon("settings").onClick(() => {
				const setting = appInternals(this.app).setting;
				setting?.open?.();
				setting?.openTabById?.(this.plugin.manifest.id);
			})
		);
		m.showAtMouseEvent(evt);
	}

	private showTabMenu(evt: MouseEvent, id: string) {
		const tab = this.session.tabs.find((t) => t.id === id);
		if (!tab) return;
		const m = newMenu();
		m.addItem((i) => i.setSection("file").setTitle("Save").setIcon("save").onClick(() => this.saveTab(id, false)));
		m.addItem((i) => i.setSection("file").setTitle("Save as…").setIcon("save").onClick(() => this.saveTab(id, true)));
		m.addItem((i) => i.setSection("file").setTitle("Rename…").setIcon("pencil").onClick(() => this.renameTab(id)));
		m.addItem((i) => i.setSection("file").setTitle("Duplicate").setIcon("copy-plus").onClick(() => this.duplicateTab(id)));
		m.addItem((i) => i.setSection("file").setTitle("Copy reference").setIcon("link").onClick(() => this.copyReference(id)));
		m.addItem((i) => i.setSection("file").setTitle("Append to today's daily note").setIcon("calendar-plus").onClick(() => this.appendToDailyNote(id)));
		if (tab.filePath && !tab.filePath.toLowerCase().endsWith(".md"))
			m.addItem((i) =>
				i.setSection("file").setTitle("Convert to Obsidian note (.md)").setIcon("file-text").onClick(() => this.convertTabToNote(id))
			);
		if (tab.filePath)
			m.addItem((i) =>
				i.setSection("file").setTitle(tab.filePath!.endsWith(".md") ? "Open in Obsidian" : "Open in default app").setIcon("external-link").onClick(() => this.openLinkedFile(tab.filePath!))
			);
		if (id !== (this.other ? this.session.split?.tabId : null))
			m.addItem((i) =>
				i
					.setSection("split")
					.setTitle(this.other ? (id === this.activeTab.id ? "Swap panes" : "Show in other pane") : "Open in split view")
					.setIcon("rows-2")
					.onClick(() => this.showInOtherPane(id))
			);
		m.addItem((i) => i.setSection("close").setTitle("Close").setIcon("x").onClick(() => this.closeTab(id)));
		m.addItem((i) => i.setSection("close").setTitle("Close others").setIcon("x-circle").onClick(() => this.closeOthers(id)));
		m.showAtMouseEvent(evt);
	}

	private duplicateTab(id: string) {
		this.flush();
		const src = this.session.tabs.find((t) => t.id === id);
		if (!src) return;
		this.newTab({ title: `${src.title} copy`, content: src.content, language: src.language, dirty: !!src.content.trim() });
	}

	// ───────────────────────────── split view ─────────────────────────────

	private get splitTab(): NotepadTab | null {
		const id = this.session.split?.tabId;
		return id ? this.session.tabs.find((t) => t.id === id) ?? null : null;
	}

	private createPane(): Pane {
		const el = this.panesEl.createDiv({ cls: "np-pane" });
		const head = el.createDiv({ cls: "np-pane-head" });
		const switcher = head.createDiv({ cls: "np-pane-switch", attr: { "aria-label": "Choose the tab this pane shows", role: "button" } });
		switcher.createSpan({ cls: "np-tab-dirty" });
		const headTitle = switcher.createSpan({ cls: "np-pane-title" });
		icon(switcher.createSpan({ cls: "np-pane-chevron" }), "chevron-down");
		const close = head.createDiv({ cls: "np-pane-close clickable-icon", attr: { "aria-label": "Close this pane" } });
		icon(close, "x");
		const editorHost = el.createDiv({ cls: "np-editor" });
		const previewEl = el.createDiv({ cls: "np-preview" });
		const pane: Pane = { el, headTitle, editorHost, previewEl, previewComp: null, editor: null };

		// Clicking or tabbing into the unfocused pane makes it the active one.
		this.registerDomEvent(el, "mousedown", () => pane === this.other && this.focusPane(pane), { capture: true });
		this.registerDomEvent(el, "focusin", () => pane === this.other && this.focusPane(pane));
		this.registerDomEvent(close, "click", (e: MouseEvent) => {
			e.stopPropagation();
			this.closePane(pane);
		});
		this.registerDomEvent(switcher, "click", (e: MouseEvent) => this.showPaneTabMenu(e, pane));

		// Drop a tab from the tab bar onto a pane to show it there.
		this.registerDomEvent(el, "dragover", (e: DragEvent) => {
			if (!this.other || !e.dataTransfer?.types.includes("text/np-tab")) return;
			e.preventDefault();
			el.addClass("is-drop-target");
		});
		this.registerDomEvent(el, "dragleave", (e: DragEvent) => {
			if (!el.contains(e.relatedTarget as Node)) el.removeClass("is-drop-target");
		});
		this.registerDomEvent(el, "drop", (e: DragEvent) => {
			el.removeClass("is-drop-target");
			const id = e.dataTransfer?.getData("text/np-tab");
			if (!id || !this.other) return;
			e.preventDefault();
			e.stopPropagation();
			this.setPaneTab(pane, id);
		});
		this.registerDomEvent(previewEl, "click", (e: MouseEvent) => {
			const a = (e.target as HTMLElement).closest("a.internal-link");
			if (!a) return;
			e.preventDefault();
			const href = a.getAttribute("data-href") ?? a.getAttribute("href") ?? "";
			void this.app.workspace.openLinkText(href, this.activeTab.filePath ?? "", Keymap.isModEvent(e));
		});
		this.registerDomEvent(previewEl, "dblclick", () => this.setPreview(false));
		return pane;
	}

	toggleSplit() {
		if (this.other) {
			this.closePane(this.other);
			return;
		}
		this.flush();
		const tabs = this.session.tabs;
		const i = tabs.findIndex((t) => t.id === this.activeTab.id);
		let pick = tabs[i + 1] ?? tabs.find((t) => t.id !== this.activeTab.id);
		if (!pick) {
			pick = this.plugin.createTab();
			tabs.push(pick);
		}
		this.session.split = { tabId: pick.id, ratio: 0.5 };
		this.openOtherPane();
		this.updatePaneChrome();
		this.renderTabs();
		this.plugin.requestPersist();
	}

	/** Put a tab into the other pane (opening the split if needed), keeping focus where it is. */
	private showInOtherPane(id: string) {
		if (this.other) {
			this.setPaneTab(this.other, id);
			return;
		}
		this.flush();
		const tabs = this.session.tabs;
		if (id === this.activeTab.id) {
			// Splitting the active tab: it moves to the new pane and this pane shows a neighbour.
			const i = tabs.findIndex((t) => t.id === id);
			let keep = tabs[i + 1] ?? tabs[i - 1];
			if (!keep) {
				keep = this.plugin.createTab();
				tabs.push(keep);
			}
			this.session.activeTabId = keep.id;
			this.loadActiveIntoEditor();
		}
		this.session.split = { tabId: id, ratio: this.session.split?.ratio ?? 0.5 };
		this.openOtherPane();
		this.updatePaneChrome();
		this.renderTabs();
		this.applyMode();
		this.updateStatus(true);
		this.plugin.requestPersist();
	}

	/**
	 * Show a tab in a specific pane. If that tab is showing in the other pane, the two panes swap tabs,
	 * so the same tab is never open twice.
	 */
	private setPaneTab(pane: Pane, id: string) {
		const s = this.session;
		if (!this.other || !s.split) {
			if (pane === this.pane) this.switchTab(id);
			return;
		}
		if (!s.tabs.some((t) => t.id === id)) return;
		const isFocused = pane === this.pane;
		const current = isFocused ? s.activeTabId : s.split.tabId;
		if (id === current) return;
		this.flush();
		const opposite = isFocused ? s.split.tabId : s.activeTabId;
		if (id === opposite) {
			// The tab is in the other pane: the two panes trade tabs.
			const a = s.activeTabId!;
			s.activeTabId = s.split.tabId;
			s.split.tabId = a;
		} else if (isFocused) s.activeTabId = id;
		else s.split.tabId = id;
		this.loadActiveIntoEditor();
		this.loadOtherPane();
		this.renderTabs();
		this.applyMode();
		this.updateStatus(true);
		this.plugin.requestPersist();
	}

	private showPaneTabMenu(evt: MouseEvent, pane: Pane) {
		evt.stopPropagation();
		const s = this.session;
		const mine = pane === this.pane ? s.activeTabId : s.split?.tabId;
		const theirs = pane === this.pane ? s.split?.tabId : s.activeTabId;
		const m = newMenu();
		for (const t of s.tabs) {
			m.addItem((i) => {
				i.setTitle(t.id === theirs ? `${t.title}  (other pane — swap)` : t.title)
					.setChecked(t.id === mine)
					.onClick(() => this.setPaneTab(pane, t.id));
				if (t.id === theirs) i.setIcon("arrow-up-down");
			});
		}
		m.addSeparator();
		m.addItem((i) =>
			i.setTitle("New tab here").setIcon("file-plus").onClick(() => {
				this.flush();
				const tab = this.plugin.createTab();
				s.tabs.push(tab);
				this.setPaneTab(pane, tab.id);
			})
		);
		m.addItem((i) => i.setTitle("Close this pane").setIcon("x").onClick(() => this.closePane(pane)));
		m.showAtMouseEvent(evt);
	}

	private openOtherPane() {
		const pane = this.createPane();
		this.other = pane;
		const tab = this.splitTab!;
		pane.editor = new EditorView({ state: this.states.get(tab.id) ?? this.createState(tab), parent: pane.editorHost });
		this.reconfigurePane(pane, tab);
		this.applyPaneMode(pane, tab);
		this.restoreScroll(pane.editor, tab);
	}

	private loadOtherPane() {
		const pane = this.other;
		const tab = this.splitTab;
		if (!pane?.editor || !tab) return;
		this.scheduleCompare();
		pane.editor.setState(this.states.get(tab.id) ?? this.createState(tab));
		this.reconfigurePane(pane, tab);
		this.applyPaneMode(pane, tab);
		this.restoreScroll(pane.editor, tab);
		this.updatePaneChrome();
	}

	/** Remove the unfocused pane (its tab stays open in the tab bar). */
	private closeOtherPane() {
		const pane = this.other;
		if (!pane) return;
		if (this.compare.on) this.stopCompare();
		this.flushPane(pane, this.session.split?.tabId ?? null);
		pane.previewComp?.unload();
		pane.editor?.destroy();
		pane.el.remove();
		this.other = null;
		this.session.split = null;
		this.updatePaneChrome();
	}

	/** Close a specific pane; the remaining one takes over. */
	private closePane(pane: Pane) {
		if (!this.other) return;
		if (pane === this.pane) this.focusPane(this.other);
		this.closeOtherPane();
		this.renderTabs();
		this.applyMode();
		this.updateStatus(true);
		this.editor?.requestMeasure();
		this.plugin.requestPersist();
	}

	/** Make the unfocused pane the focused one. */
	private focusPane(pane: Pane) {
		if (!this.other || pane !== this.other || !this.session.split) return;
		this.flush();
		const prev = this.pane;
		this.pane = pane;
		this.other = prev;
		const s = this.session;
		const prevActive = s.activeTabId!;
		s.activeTabId = s.split!.tabId;
		s.split!.tabId = prevActive;
		this.updatePaneChrome();
		this.renderTabs();
		this.applyMode();
		this.updateStatus(true);
		this.syncSearchButton();
		this.plugin.requestPersist();
	}

	private setSplitDirection(dir: "vertical" | "horizontal") {
		this.session.splitDirection = dir;
		this.updatePaneChrome();
		this.editor?.requestMeasure();
		this.other?.editor?.requestMeasure();
		this.plugin.requestPersist();
	}

	private updatePaneChrome() {
		if (!this.panesEl) return;
		const split = !!this.other;
		const horizontal = this.session.splitDirection === "horizontal";
		this.panesEl.toggleClass("is-split", split);
		this.panesEl.toggleClass("is-horizontal", horizontal);
		this.splitBtn?.toggleClass("is-active", split);
		const splitIcon = horizontal ? "columns-2" : "rows-2";
		if (this.splitBtn && this.splitBtn.dataset.icon !== splitIcon) {
			icon(this.splitBtn, splitIcon, "columns");
			this.splitBtn.dataset.icon = splitIcon;
		}

		// Keep DOM order stable: first pane, divider, second pane.
		const panes = [this.pane, this.other].filter(Boolean) as Pane[];
		const first = panes.find((p) => p.el === this.panesEl.firstElementChild) ?? this.pane;
		const second = panes.find((p) => p !== first);
		// Only move the divider when needed: re-inserting it would cancel an in-progress drag.
		if (second) {
			if (this.dividerEl.nextElementSibling !== second.el) this.panesEl.insertBefore(this.dividerEl, second.el);
		} else if (this.panesEl.lastElementChild !== this.dividerEl) this.panesEl.appendChild(this.dividerEl);

		const ratio = Math.min(0.85, Math.max(0.15, this.session.split?.ratio ?? 0.5));
		setCssVars(first.el, { "--np-pane-grow": split ? String(ratio) : "1" });
		if (second) setCssVars(second.el, { "--np-pane-grow": String(1 - ratio) });

		for (const p of panes) {
			const tab = p === this.pane ? this.activeTab : this.splitTab;
			p.el.toggleClass("is-focused", split && p === this.pane);
			p.el.toggleClass("is-dirty", !!tab?.dirty);
			p.headTitle.setText(tab ? `${tab.title} · ${getLanguage(tab.language).name}` : "");
		}
	}

	private startDividerDrag(e: PointerEvent) {
		if (!this.other || !this.session.split) return;
		e.preventDefault();
		const horizontal = this.session.splitDirection === "horizontal";
		const rect = this.panesEl.getBoundingClientRect();
		const win = this.dividerEl.win ?? window;
		this.dividerEl.addClass("is-dragging");
		this.panesEl.addClass("is-resizing");
		const move = (ev: PointerEvent) => {
			const r = horizontal ? (ev.clientX - rect.left) / rect.width : (ev.clientY - rect.top) / rect.height;
			this.session.split!.ratio = Math.min(0.85, Math.max(0.15, r));
			this.updatePaneChrome();
		};
		const up = () => {
			win.removeEventListener("pointermove", move);
			win.removeEventListener("pointerup", up);
			this.dividerEl.removeClass("is-dragging");
			this.panesEl.removeClass("is-resizing");
			this.editor?.requestMeasure();
			this.other?.editor?.requestMeasure();
			this.plugin.requestPersist();
		};
		win.addEventListener("pointermove", move);
		win.addEventListener("pointerup", up);
	}

	// ───────────────────────────── tools ─────────────────────────────

	/** Run a command on the focused editor (not in reading view). */
	private withEditor(fn: (v: EditorView) => boolean | void): void {
		if (!this.editor || this.isPreview()) {
			new Notice("Switch to Source view to edit.");
			return;
		}
		fn(this.editor);
		this.editor.focus();
	}

	private runTransform(fn: (text: string) => string, label: string) {
		this.withEditor((v) => {
			try {
				if (!applyTransform(v, fn)) new Notice(`${label}: nothing to change`);
			} catch (e) {
				new Notice((e as Error).message, 6000);
			}
		});
	}

	private indentString() {
		const s = this.plugin.settings;
		return s.indentWithTabs ? "\t" : " ".repeat(s.tabSize);
	}

	/** Format (pretty-print) or minify based on the tab's language. */
	formatDocument(minify: boolean) {
		const lang = this.activeTab.language;
		const ind = this.indentString();
		const sqlDialect: Record<string, typeof sql> = { sql, plsql, pgsql: postgresql, mysql };
		if (lang === "json") this.runTransform((t) => (minify ? minifyJson(t) : formatJson(t, ind)), "Format JSON");
		else if (lang === "xml" || lang === "html") this.runTransform((t) => (minify ? minifyXml(t, lang === "html") : formatXml(t, ind, lang === "html")), "Format XML");
		else if (sqlDialect[lang] && !minify)
			this.runTransform(
				(t) =>
					formatDialect(t, {
						dialect: sqlDialect[lang],
						tabWidth: this.plugin.settings.tabSize,
						useTabs: this.plugin.settings.indentWithTabs,
						keywordCase: "upper",
					}),
				"Format SQL"
			);
		else new Notice(minify ? "Minify works for JSON and XML tabs." : "Format works for JSON, XML, HTML and SQL tabs. Set the tab's language first.", 6000);
	}

	/** Obsidian has no nested menus: a "›" item opens a second menu in the same place. */
	private menuAt: { x: number; y: number } | null = null;

	private showToolsMenu(at?: { x: number; y: number }) {
		const pos = at ?? this.anchorBelow(this.toolsBtn);
		this.menuAt = pos;
		const tab = this.activeTab;
		const m = newMenu();
		const sub = (title: string, ic: string, open: () => void) =>
			m.addItem((i) => i.setSection("groups").setTitle(`${title}  ›`).setIcon(ic).onClick(() => window.setTimeout(open, 0)));
		sub("Lines", "list", () => this.showLinesMenu());
		sub("Case", "case-sensitive", () => this.showCaseMenu());
		sub("Format and encode", "braces", () => this.showFormatMenu());
		sub("Highlight", "highlighter", () => this.showHighlightMenu());
		sub("Bookmarks", "bookmark", () => this.showBookmarksMenu());
		m.addItem((i) => i.setSection("nav").setTitle("Go to line…").setIcon("corner-down-right").onClick(() => this.goToLine()));
		m.addItem((i) => i.setSection("nav").setTitle("Find in all tabs…").setIcon("files").onClick(() => this.openFindAll()));
		m.addItem((i) =>
			i
				.setSection("nav")
				.setTitle(this.compare.on ? "Stop comparing" : this.other ? "Compare the two panes" : "Compare with…  ›")
				.setIcon("git-compare")
				.onClick(() => (this.compare.on ? this.stopCompare() : this.other ? this.startCompare() : window.setTimeout(() => this.showCompareMenu(), 0)))
		);
		if (tab.filePath)
			m.addItem((i) =>
				i
					.setSection("file")
					.setTitle("Follow file changes (tail)")
					.setIcon("activity")
					.setChecked(!!tab.follow)
					.onClick(() => this.toggleFollow(tab.id))
			);
		m.addItem((i) => i.setSection("file").setTitle(`Line endings: ${tab.eol}  ›`).setIcon("corner-down-left").onClick(() => window.setTimeout(() => this.showEolMenu(), 0)));
		m.addItem((i) =>
			i.setSection("prefs").setTitle("Word completion").setIcon("text-cursor-input").setChecked(this.plugin.settings.wordCompletion).onClick(() => this.toggleSetting("wordCompletion"))
		);
		m.addItem((i) => i.setSection("prefs").setTitle("Minimap").setIcon("map").setChecked(this.plugin.settings.showMinimap).onClick(() => this.toggleSetting("showMinimap")));
		m.showAtPosition(pos);
	}

	private anchorBelow(el: HTMLElement) {
		const r = el.getBoundingClientRect();
		return { x: r.left, y: r.bottom + 4 };
	}

	private subMenu(build: (m: ReturnType<typeof newMenu>) => void) {
		const m = newMenu();
		m.addItem((i) => i.setSection("back").setTitle("‹  Tools").setIcon("arrow-left").onClick(() => window.setTimeout(() => this.showToolsMenu(this.menuAt ?? undefined), 0)));
		build(m);
		m.showAtPosition(this.menuAt ?? this.anchorBelow(this.toolsBtn));
	}

	private showLinesMenu() {
		const sel = this.editor && !this.editor.state.selection.main.empty;
		this.subMenu((m) => {
			const op = (title: string, ic: string, o: LineOp) =>
				m.addItem((i) => i.setSection("ops").setTitle(title).setIcon(ic).onClick(() => this.withEditor((v) => void (applyLineOp(v, o) || new Notice(`${title}: nothing to change`)))));
			m.addItem((i) => i.setSection("scope").setTitle(sel ? "Applies to the selected lines" : "Applies to the whole tab (select lines to limit it)").setDisabled(true));
			op("Sort A → Z", "arrow-down-a-z", "sortAsc");
			op("Sort Z → A", "arrow-up-z-a", "sortDesc");
			op("Sort by length", "arrow-down-narrow-wide", "sortByLength");
			op("Reverse order", "arrow-up-down", "reverse");
			op("Remove duplicate lines", "copy-minus", "removeDuplicates");
			op("Remove empty lines", "eraser", "removeEmpty");
			op("Trim trailing spaces", "align-left", "trimTrailing");
			op("Trim leading spaces", "align-right", "trimLeading");
			op("Join lines  (Ctrl+J)", "wrap-text", "join");
			m.addItem((i) => i.setSection("more").setTitle("Duplicate line  (Ctrl+D)").setIcon("copy-plus").onClick(() => this.withEditor((v) => copyLineDown(v))));
			m.addItem((i) => i.setSection("indent").setTitle("Indentation → spaces").setIcon("indent").onClick(() => this.withEditor((v) => applyIndent(v, "spaces", this.plugin.settings.tabSize))));
			m.addItem((i) => i.setSection("indent").setTitle("Indentation → tabs").setIcon("indent").onClick(() => this.withEditor((v) => applyIndent(v, "tabs", this.plugin.settings.tabSize))));
		});
	}

	private showCaseMenu() {
		this.subMenu((m) => {
			const op = (title: string, o: CaseOp) => m.addItem((i) => i.setSection("case").setTitle(title).onClick(() => this.withEditor((v) => applyCase(v, o))));
			m.addItem((i) => i.setSection("scope").setTitle("Applies to the selection, or the word at the cursor").setDisabled(true));
			op("UPPERCASE  (Ctrl+Shift+U)", "upper");
			op("lowercase  (Ctrl+U)", "lower");
			op("Title Case", "title");
			op("Sentence case", "sentence");
			op("iNVERT cASE", "invert");
		});
	}

	private showFormatMenu() {
		const lang = getLanguage(this.activeTab.language).name;
		this.subMenu((m) => {
			m.addItem((i) => i.setSection("fmt").setTitle(`Format document (${lang})  Shift+Alt+F`).setIcon("align-left").onClick(() => this.formatDocument(false)));
			m.addItem((i) => i.setSection("fmt").setTitle("Minify (JSON / XML)").setIcon("minimize-2").onClick(() => this.formatDocument(true)));
			m.addItem((i) => i.setSection("enc").setTitle("Base64 encode").setIcon("lock").onClick(() => this.runTransform(base64Encode, "Base64 encode")));
			m.addItem((i) => i.setSection("enc").setTitle("Base64 decode").setIcon("unlock").onClick(() => this.runTransform(base64Decode, "Base64 decode")));
			m.addItem((i) => i.setSection("enc").setTitle("URL encode").setIcon("link").onClick(() => this.runTransform(urlEncode, "URL encode")));
			m.addItem((i) => i.setSection("enc").setTitle("URL decode").setIcon("link-2").onClick(() => this.runTransform(urlDecode, "URL decode")));
			m.addItem((i) => i.setSection("note").setTitle("Works on the selection, or the whole tab").setDisabled(true));
		});
	}

	/** Highlight menu items: a coloured swatch per style. */
	private styleItems(m: ReturnType<typeof newMenu>, section: string) {
		if (!this.editor) return;
		const slots = this.editor.state.field(styleTokensField);
		const counts = styleCounts(this.editor.state);
		const label = (text: string) => {
			const one = text.replace(/\s+/g, " ").trim();
			return `"${one.length > 24 ? one.slice(0, 24) + "…" : one}"`;
		};
		for (let i = 0; i < STYLE_COUNT; i++) {
			const list = slots[i];
			const what = list.length === 1 ? label(list[0].text) : `${list.length} highlights`;
			m.addItem((item) => {
				item
					.setSection(section)
					.setTitle(list.length ? `Style ${i + 1}: ${what} (${counts[i]})  (Alt+${i + 1})` : `Highlight with style ${i + 1}  (Alt+${i + 1})`)
					.setIcon("circle")
					.onClick(() => this.withEditor((v) => void (styleToken(v, i) || new Notice("Put the cursor on a word or select some text first."))));
				menuDom(item)?.addClass(`np-style-item-${i + 1}`);
			});
		}
	}

	private showHighlightMenu() {
		this.subMenu((m) => {
			this.styleItems(m, "styles");
			m.addItem((i) => i.setSection("nav").setTitle("Next highlighted").setIcon("arrow-down").onClick(() => this.withEditor((v) => jumpToStyled(v, 1))));
			m.addItem((i) => i.setSection("nav").setTitle("Previous highlighted").setIcon("arrow-up").onClick(() => this.withEditor((v) => jumpToStyled(v, -1))));
			m.addItem((i) => i.setSection("clear").setTitle("Clear this highlight").setIcon("eraser").onClick(() => this.withEditor((v) => clearStyle(v))));
			const slots = this.editor?.state.field(styleTokensField) ?? [];
			slots.forEach((list, n) => {
				if (list.length)
					m.addItem((i) => {
						i.setSection("clear").setTitle(`Clear style ${n + 1}`).setIcon("circle-off").onClick(() => this.withEditor((v) => clearSlot(v, n)));
						menuDom(i)?.addClass(`np-style-item-${n + 1}`);
					});
			});
			m.addItem((i) => i.setSection("clear").setTitle("Clear all highlights  (Alt+0)").setIcon("x").onClick(() => this.withEditor((v) => clearStyle(v, true))));
		});
	}

	private showBookmarksMenu() {
		this.subMenu((m) => {
			m.addItem((i) => i.setSection("bm").setTitle("Toggle bookmark  (Ctrl+F2)").setIcon("bookmark").onClick(() => this.withEditor((v) => toggleBookmarks(v))));
			m.addItem((i) => i.setSection("bm").setTitle("Next bookmark  (F2)").setIcon("arrow-down").onClick(() => this.withEditor((v) => jumpToBookmark(v, 1))));
			m.addItem((i) => i.setSection("bm").setTitle("Previous bookmark  (Shift+F2)").setIcon("arrow-up").onClick(() => this.withEditor((v) => jumpToBookmark(v, -1))));
			m.addItem((i) =>
				i.setSection("find").setTitle("Bookmark lines matching the find text").setIcon("search").onClick(() =>
					this.withEditor((v) => {
						const q = getSearchQuery(v.state);
						const re = buildRegExp({ text: q.search, caseSensitive: q.caseSensitive, wholeWord: q.wholeWord, regexp: q.regexp });
						if (!re) return void new Notice("Type something in the find bar (Ctrl/Cmd+F) first.");
						new Notice(`Bookmarked ${bookmarkMatchingLines(v, re)} line(s)`);
					})
				)
			);
			m.addItem((i) =>
				i.setSection("act").setTitle("Copy bookmarked lines").setIcon("copy").onClick(async () => {
					if (!this.editor) return;
					await navigator.clipboard.writeText(bookmarkedText(this.editor.state));
					new Notice("Copied bookmarked lines");
				})
			);
			m.addItem((i) => i.setSection("act").setTitle("Delete bookmarked lines").setIcon("trash-2").onClick(() => this.withEditor((v) => void new Notice(`Deleted ${deleteLines(v, "bookmarked")} line(s)`))));
			m.addItem((i) => i.setSection("act").setTitle("Delete lines without bookmarks").setIcon("trash").onClick(() => this.withEditor((v) => void new Notice(`Deleted ${deleteLines(v, "unbookmarked")} line(s)`))));
			m.addItem((i) => i.setSection("clear").setTitle("Clear all bookmarks").setIcon("x").onClick(() => this.withEditor((v) => clearBookmarks(v))));
		});
	}

	private showCompareMenu() {
		const others = this.session.tabs.filter((t) => t.id !== this.activeTab.id);
		this.subMenu((m) => {
			if (!others.length) m.addItem((i) => i.setTitle("Open another tab to compare with").setDisabled(true));
			for (const t of others) m.addItem((i) => i.setSection("tabs").setTitle(t.title).setIcon("file-text").onClick(() => this.compareWith(t.id)));
		});
	}

	/** The editor's right-click menu. */
	private showEditorMenu(e: MouseEvent) {
		const v = this.editor;
		if (!v) return;
		const hasSel = !v.state.selection.main.empty;
		const ro = !!this.activeTab.follow;
		const m = newMenu();
		m.addItem((i) =>
			i.setSection("clip").setTitle("Cut").setIcon("scissors").setDisabled(!hasSel || ro).onClick(async () => {
				const r = v.state.selection.main;
				await navigator.clipboard.writeText(v.state.sliceDoc(r.from, r.to));
				v.dispatch({ changes: { from: r.from, to: r.to }, userEvent: "delete.cut" });
			})
		);
		m.addItem((i) =>
			i.setSection("clip").setTitle("Copy").setIcon("copy").setDisabled(!hasSel).onClick(async () => {
				const r = v.state.selection.main;
				await navigator.clipboard.writeText(v.state.sliceDoc(r.from, r.to));
			})
		);
		m.addItem((i) =>
			i.setSection("clip").setTitle("Paste").setIcon("clipboard-paste").setDisabled(ro).onClick(async () => {
				const text = await navigator.clipboard.readText();
				v.dispatch(v.state.replaceSelection(text));
				v.focus();
			})
		);
		m.addItem((i) => i.setSection("clip").setTitle("Select all").setIcon("text-select").onClick(() => (selectAll(v), v.focus())));
		this.styleItems(m, "styles");
		m.addItem((i) => i.setSection("styles2").setTitle("Clear this highlight").setIcon("eraser").onClick(() => clearStyle(v)));
		m.addItem((i) => i.setSection("bm").setTitle("Toggle bookmark  (Ctrl+F2)").setIcon("bookmark").onClick(() => toggleBookmarks(v)));
		m.addItem((i) => i.setSection("bm").setTitle("Go to line…  (Ctrl+G)").setIcon("corner-down-right").onClick(() => this.goToLine()));
		m.addItem((i) => i.setSection("more").setTitle("More tools  ›").setIcon("wrench").onClick(() => window.setTimeout(() => this.showToolsMenu({ x: e.clientX, y: e.clientY }), 0)));
		m.showAtMouseEvent(e);
	}

	private showEolMenu(e?: MouseEvent) {
		const tab = this.activeTab;
		const m = newMenu();
		for (const eol of ["LF", "CRLF"] as const)
			m.addItem((i) =>
				i
					.setTitle(eol === "LF" ? "LF — Linux, macOS" : "CRLF — Windows")
					.setChecked(tab.eol === eol)
					.onClick(() => {
						if (tab.eol === eol) return;
						tab.eol = eol;
						if (tab.filePath) tab.dirty = true;
						this.renderTabs();
						this.updateStatus(false);
						this.plugin.requestPersist();
						new Notice(tab.filePath ? `Line endings set to ${eol}. Save to apply.` : `Line endings set to ${eol}.`);
					})
			);
		if (e) m.showAtMouseEvent(e);
		else m.showAtPosition(this.menuAt ?? this.anchorBelow(this.toolsBtn));
	}

	async goToLine() {
		const v = this.editor;
		if (!v || this.isPreview()) return;
		const total = v.state.doc.lines;
		const cur = v.state.doc.lineAt(v.state.selection.main.head).number;
		const input = await prompt(this.app, {
			heading: "Go to line",
			label: `Line (1–${total}), optionally :column`,
			value: String(cur),
			cta: "Go",
		});
		if (!input) return;
		const m = /^\s*(\d+)(?:\s*[:,]\s*(\d+))?\s*$/.exec(input);
		if (!m) return void new Notice("Enter a line number, like 120 or 120:5");
		const line = v.state.doc.line(Math.min(Math.max(1, Number(m[1])), total));
		const pos = line.from + Math.min(Math.max(0, Number(m[2] ?? 1) - 1), line.length);
		v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
		v.focus();
	}

	openFindAll() {
		if (this.files.isOpen) this.files.close();
		const q = this.editor ? getSearchQuery(this.editor.state) : null;
		const sel = this.editor?.state.selection.main;
		const selText = this.editor && sel && !sel.empty && sel.to - sel.from < 200 ? this.editor.state.sliceDoc(sel.from, sel.to) : "";
		this.findAll.open(selText ? { text: selText } : q?.search ? { text: q.search, caseSensitive: q.caseSensitive, wholeWord: q.wholeWord, regexp: q.regexp } : undefined);
	}

	onOverlayClosed() {
		if (!this.isPreview()) this.editor?.focus();
	}

	/** Show a tab and select a range in it (used by Find in all tabs). */
	revealRange(tabId: string, from: number, to: number) {
		this.findAll.close();
		if (tabId !== this.activeTab.id) this.switchTab(tabId);
		if (this.isPreview()) this.setPreview(false);
		const v = this.editor;
		if (!v) return;
		const max = v.state.doc.length;
		v.dispatch({ selection: { anchor: Math.min(from, max), head: Math.min(to, max) }, effects: EditorView.scrollIntoView(Math.min(from, max), { y: "center" }) });
		v.focus();
	}

	// ── follow mode

	async toggleFollow(id: string) {
		const tab = this.session.tabs.find((t) => t.id === id);
		if (!tab?.filePath) return void new Notice("Follow mode needs a tab that's saved to a file.");
		if (!tab.follow && tab.dirty) {
			const ok = await choose(this.app, "Follow file changes?", `"${tab.title}" has unsaved changes. Following reloads it from disk and makes it read-only.`, [
				{ id: "cancel", label: "Cancel" },
				{ id: "save", label: "Save, then follow", cta: true },
				{ id: "discard", label: "Discard changes", warning: true },
			]);
			if (!ok || ok === "cancel") return;
			if (ok === "save" && !(await this.saveTab(id, false))) return;
		}
		tab.follow = !tab.follow;
		if (tab.follow) {
			const f = this.app.vault.getAbstractFileByPath(tab.filePath);
			if (f instanceof TFile) {
				const parsed = this.plugin.parseFile(f, await this.app.vault.read(f));
				tab.dirty = false;
				this.replaceTabContent(id, parsed.content);
			}
			new Notice(`Following ${tab.title}: it reloads when the file changes. Click "Following" in the status bar to stop.`);
		}
		this.reconfigure();
		this.updateStatus(false);
		this.plugin.requestPersist();
	}

	// ── compare

	/** Compare the current tab against `id`: the chosen tab is the base (first pane), the current tab the second. */
	compareWith(id: string) {
		const current = this.activeTab.id;
		if (!this.other || this.session.split?.tabId !== id) this.showInOtherPane(id);
		const sides = this.paneSides();
		if (sides && this.other && sides.a !== this.other) {
			// Base is in the second pane: trade tabs so the base is first, then keep working in the current tab.
			this.setPaneTab(this.other, current);
			if (this.other) this.focusPane(this.other);
		}
		this.startCompare();
	}

	startCompare() {
		if (!this.other) return void new Notice("Open a second tab in split view to compare.");
		this.compare.on = true;
		this.compareBar.addClass("is-visible");
		this.runCompare();
	}

	stopCompare() {
		this.compare.on = false;
		this.compare.chunks = [];
		this.compareBar.removeClass("is-visible");
		for (const p of [this.pane, this.other]) p?.editor?.dispatch({ effects: setDiff.of(null) });
	}

	private scheduleCompare() {
		if (!this.compare.on) return;
		if (this.compare.timer) window.clearTimeout(this.compare.timer);
		this.compare.timer = window.setTimeout(() => {
			this.compare.timer = null;
			this.runCompare();
		}, 250);
	}

	/** Side "a" is the first (top/left) pane, "b" the second. */
	private paneSides(): { a: Pane; b: Pane } | null {
		if (!this.other) return null;
		const first = this.panesEl.firstElementChild === this.pane.el ? this.pane : this.other;
		return { a: first, b: first === this.pane ? this.other : this.pane };
	}

	private runCompare() {
		const sides = this.paneSides();
		if (!this.compare.on || !sides?.a.editor || !sides.b.editor) return;
		const chunks = computeChunks(sides.a.editor.state.doc, sides.b.editor.state.doc);
		this.compare.chunks = chunks;
		sides.a.editor.dispatch({ effects: setDiff.of({ side: "a", chunks }) });
		sides.b.editor.dispatch({ effects: setDiff.of({ side: "b", chunks }) });
		const titleOf = (p: Pane) => (p === this.pane ? this.activeTab.title : this.splitTab?.title ?? "");
		let added = 0;
		let removed = 0;
		for (const c of chunks) {
			if (c.toB > c.fromB) added += sides.b.editor.state.doc.lineAt(Math.min(c.endB, sides.b.editor.state.doc.length)).number - sides.b.editor.state.doc.lineAt(c.fromB).number + 1;
			if (c.toA > c.fromA) removed += sides.a.editor.state.doc.lineAt(Math.min(c.endA, sides.a.editor.state.doc.length)).number - sides.a.editor.state.doc.lineAt(c.fromA).number + 1;
		}
		this.compareText.empty();
		this.compareText.createSpan({ cls: "np-compare-names", text: `${titleOf(sides.a)} ↔ ${titleOf(sides.b)}` });
		this.compareText.createSpan({
			cls: "np-compare-stats",
			text: chunks.length ? ` · ${chunks.length} difference${chunks.length === 1 ? "" : "s"} · −${removed} +${added} lines` : " · identical",
		});
	}

	private jumpDiff(dir: 1 | -1) {
		const sides = this.paneSides();
		if (!sides || !this.editor) return;
		const side: Side = this.pane === sides.a ? "a" : "b";
		const starts = chunkStarts(this.compare.chunks, side, this.editor.state.doc);
		const i = jumpToChunk(this.editor, starts, dir);
		if (i === null) return void new Notice("No differences");
		// Bring the matching place in the other pane into view too.
		const otherPane = side === "a" ? sides.b : sides.a;
		const ed = otherPane.editor;
		if (ed) {
			const c = this.compare.chunks[i];
			const pos = Math.min(side === "a" ? c.fromB : c.fromA, ed.state.doc.length);
			ed.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "center" }) });
		}
	}

	// ───────────────────────────── status bar ─────────────────────────────

	updateStatus(recount: boolean) {
		if (!this.editor || !this.statusEl) return;
		const st = this.editor.state;
		const sel = st.selection.main;
		const line = st.doc.lineAt(sel.head);
		const selLen = st.selection.ranges.reduce((n, r) => n + (r.to - r.from), 0);
		this.posEl.setText(`Ln ${line.number}, Col ${sel.head - line.from + 1}${selLen ? ` (${selLen} sel)` : ""}`);

		const tab = this.activeTab;
		this.langLabel.setText(getLanguage(tab.language).name);
		this.eolBtn.setText(tab.eol ?? "LF");
		this.followEl.toggleClass("is-visible", !!tab.follow);
		this.fileEl.setText(tab.filePath ? `${tab.dirty ? "● " : ""}${tab.filePath}` : "Not saved to a file");
		this.fileEl.toggleClass("is-linked", !!tab.filePath);
		this.fileEl.setAttr("aria-label", tab.filePath ? "Open the linked file" : "Kept in the notepad session. Save it to create a file.");

		if (recount) {
			if (this.countTimer) window.clearTimeout(this.countTimer);
			this.countTimer = window.setTimeout(() => {
				this.countTimer = null;
				if (!this.editor) return;
				const doc = this.editor.state.doc;
				const text = doc.toString();
				const words = text.trim() ? text.trim().split(/\s+/).length : 0;
				this.countEl.setText(`${doc.lines} ln · ${words} w · ${doc.length} ch`);
			}, 150);
		}
	}
}
