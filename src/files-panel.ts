import { Notice, Platform, TFile, TFolder, normalizePath, setIcon } from "obsidian";
import { detectAllExtensions, enableDetectAllExtensions, nonMarkdownProblems, openSettingsTab, syncState } from "./compat";
import type NotepadSidebarPlugin from "./main";
import type { NotepadView } from "./view";
import { OPENABLE_EXTENSIONS, getLanguage, languageFromExtension } from "./languages";
import { choose, prompt } from "./modals";
import { appIcon, newMenu } from "./ui";

type Scope = "folder" | "vault";
type Sort = "modified" | "name" | "size" | "created";

const SORT_LABELS: Record<Sort, string> = {
	modified: "Last modified",
	created: "Date created",
	name: "Name",
	size: "Size",
};

interface Stats {
	mtime: number;
	lines: number;
	words: number;
	language: string;
}

export function formatSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function relativeTime(ts: number): string {
	const s = Math.round((Date.now() - ts) / 1000);
	if (s < 45) return "just now";
	const m = Math.round(s / 60);
	if (m < 60) return `${m}m ago`;
	const h = Math.round(m / 60);
	if (h < 24) return `${h}h ago`;
	const d = Math.round(h / 24);
	if (d < 7) return `${d}d ago`;
	return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric", year: d > 300 ? "numeric" : undefined });
}

export class FilesPanel {
	el: HTMLElement;
	private listEl: HTMLElement;
	private summaryEl: HTMLElement;
	private bannerEl: HTMLElement;
	private titleEl: HTMLElement;
	private sortBtn: HTMLElement;
	private scopeBtns: Record<Scope, HTMLElement>;
	private scope: Scope = "folder";
	private sort: Sort = "modified";
	private query = "";
	private stats = new Map<string, Stats>();
	private refreshTimer: number | null = null;
	isOpen = false;

	constructor(private view: NotepadView, private plugin: NotepadSidebarPlugin, parent: HTMLElement) {
		this.el = parent.createDiv({ cls: "np-files" });

		const head = this.el.createDiv({ cls: "np-files-head" });
		const titleWrap = head.createDiv({ cls: "np-files-title" });
		setIcon(titleWrap.createSpan({ cls: "np-files-title-icon" }), "folder-open");
		this.titleEl = titleWrap.createSpan();
		const close = head.createDiv({ cls: "clickable-icon", attr: { "aria-label": "Close" } });
		setIcon(close, "x");
		close.addEventListener("click", () => this.close());

		const controls = this.el.createDiv({ cls: "np-files-controls" });
		const search = controls.createDiv({ cls: "search-input-container np-files-search" });
		const input = search.createEl("input", { type: "search", attr: { placeholder: "Filter by name or path", spellcheck: "false" } });
		input.addEventListener("input", () => {
			this.query = input.value.trim().toLowerCase();
			this.render();
		});

		const row = controls.createDiv({ cls: "np-files-row" });
		const seg = row.createDiv({ cls: "np-seg" });
		this.scopeBtns = {
			folder: seg.createEl("button", { cls: "np-seg-btn", text: "Notes folder" }),
			vault: seg.createEl("button", { cls: "np-seg-btn", text: "Whole vault" }),
		};
		for (const k of ["folder", "vault"] as Scope[]) {
			this.scopeBtns[k].addEventListener("click", () => {
				this.scope = k;
				this.render();
			});
		}
		this.sortBtn = row.createDiv({ cls: "np-files-sort clickable-icon", attr: { "aria-label": "Sort" } });
		this.sortBtn.addEventListener("click", (e) => this.showSortMenu(e));

		this.summaryEl = this.el.createDiv({ cls: "np-files-summary" });
		this.bannerEl = this.el.createDiv({ cls: "np-files-banner" });
		this.listEl = this.el.createDiv({ cls: "np-files-list" });
	}

	toggle() {
		this.isOpen ? this.close() : this.open();
	}
	open() {
		this.isOpen = true;
		this.el.addClass("is-open");
		this.view.onFilesPanelToggled(true);
		this.render();
	}
	close() {
		this.isOpen = false;
		this.el.removeClass("is-open");
		this.view.onFilesPanelToggled(false);
	}

	scheduleRefresh() {
		if (!this.isOpen) return;
		if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
		this.refreshTimer = window.setTimeout(() => {
			this.refreshTimer = null;
			this.render();
		}, 150);
	}

	private get folderPath() {
		return normalizePath(this.plugin.settings.notesFolder || "Notepad");
	}

	private files(): TFile[] {
		const vault = this.plugin.app.vault;
		let files: TFile[];
		if (this.scope === "folder") {
			const folder = vault.getAbstractFileByPath(this.folderPath);
			files = [];
			const walk = (f: TFolder) => {
				for (const ch of f.children) {
					if (ch instanceof TFile) files.push(ch);
					else if (ch instanceof TFolder) walk(ch);
				}
			};
			if (folder instanceof TFolder) walk(folder);
		} else {
			files = vault.getFiles().filter((f) => OPENABLE_EXTENSIONS.has(f.extension.toLowerCase()));
		}
		if (this.query) files = files.filter((f) => f.path.toLowerCase().includes(this.query));
		const by: Record<Sort, (a: TFile, b: TFile) => number> = {
			modified: (a, b) => b.stat.mtime - a.stat.mtime,
			created: (a, b) => b.stat.ctime - a.stat.ctime,
			name: (a, b) => a.basename.localeCompare(b.basename, undefined, { numeric: true }),
			size: (a, b) => b.stat.size - a.stat.size,
		};
		return files.sort(by[this.sort]);
	}

	private showSortMenu(evt: MouseEvent) {
		const m = newMenu();
		for (const k of Object.keys(SORT_LABELS) as Sort[]) {
			m.addItem((i) =>
				i.setTitle(SORT_LABELS[k]).setChecked(this.sort === k).onClick(() => {
					this.sort = k;
					this.render();
				})
			);
		}
		m.showAtMouseEvent(evt);
	}

	render() {
		if (!this.isOpen) return;
		this.titleEl.setText(this.scope === "folder" ? this.folderPath : "Vault");
		for (const k of ["folder", "vault"] as Scope[]) this.scopeBtns[k].toggleClass("is-active", this.scope === k);
		this.sortBtn.empty();
		setIcon(this.sortBtn, "arrow-up-down");
		this.sortBtn.setAttr("aria-label", `Sort: ${SORT_LABELS[this.sort]}`);

		const all = this.files();
		const shown = all.slice(0, 500);
		const openPaths = new Set(this.plugin.session.tabs.map((t) => t.filePath).filter(Boolean) as string[]);
		const total = all.reduce((n, f) => n + f.stat.size, 0);
		const openCount = all.filter((f) => openPaths.has(f.path)).length;
		this.summaryEl.setText(
			`${all.length} file${all.length === 1 ? "" : "s"} · ${formatSize(total)}${openCount ? ` · ${openCount} open in tabs` : ""}`
		);

		this.renderBanner(all);
		this.listEl.empty();
		if (!all.length) {
			const empty = this.listEl.createDiv({ cls: "np-files-empty" });
			setIcon(empty.createDiv({ cls: "np-files-empty-icon" }), "file-plus");
			if (this.query) {
				empty.createDiv({ cls: "np-files-empty-title", text: "No matches" });
				empty.createDiv({ text: "Try a different filter." });
			} else if (this.scope === "folder") {
				empty.createDiv({ cls: "np-files-empty-title", text: "Start your notes folder" });
				empty.createDiv({ text: `Save a tab with Ctrl/Cmd+S and it'll appear in ${this.folderPath}.` });
			} else {
				empty.createDiv({ cls: "np-files-empty-title", text: "No text files in this vault" });
			}
			return;
		}

		for (const f of shown) this.renderRow(f, openPaths.has(f.path));
		if (all.length > shown.length)
			this.listEl.createDiv({ cls: "np-files-more", text: `${all.length - shown.length} more — use the filter to narrow down.` });
	}

	/** Explain (and offer fixes) when some listed files won't show or sync on other devices. */
	private renderBanner(files: TFile[]) {
		const el = this.bannerEl;
		el.empty();
		const app = this.plugin.app;
		const nonMd = files.filter((f) => f.extension.toLowerCase() !== "md");
		const problems = this.plugin.settings.showFormatTips && nonMd.length ? nonMarkdownProblems(app) : [];
		el.toggleClass("is-visible", problems.length > 0);
		if (!problems.length) return;
		setIcon(el.createSpan({ cls: "np-files-banner-icon" }), "info");
		const body = el.createDiv();
		body.createDiv({
			text: `${nonMd.length} file${nonMd.length === 1 ? " isn't a" : "s aren't"} Markdown note${nonMd.length === 1 ? "" : "s"}, so ${nonMd.length === 1 ? "it's" : "they're"} ${problems.join(" and ")}.`,
		});
		const actions = body.createDiv({ cls: "np-files-banner-actions" });
		const link = (text: string, run: () => void) => {
			const a = actions.createEl("a", { text, href: "#" });
			a.addEventListener("click", (e) => {
				e.preventDefault();
				run();
			});
		};
		if (detectAllExtensions(app) === false)
			link("Show in file explorer", () => {
				if (!enableDetectAllExtensions(app)) openSettingsTab(app, "file");
				this.render();
			});
		const sync = syncState(app);
		if (sync === "other-off" || sync === "unknown") link("Sync settings", () => openSettingsTab(app, "sync"));
		actions.createSpan({ cls: "np-files-banner-tip", text: "Or right-click a file → Convert to note" });
	}

	private renderRow(f: TFile, isOpen: boolean) {
		const row = this.listEl.createDiv({ cls: "np-file" + (isOpen ? " is-open" : "") });
		const ext = f.extension.toLowerCase();
		const lang = ext === "md" ? "markdown" : languageFromExtension(ext);
		const icon = row.createDiv({ cls: "np-file-icon" });
		setIcon(icon, ext === "md" ? "file-text" : "file-code");

		const body = row.createDiv({ cls: "np-file-body" });
		const top = body.createDiv({ cls: "np-file-top" });
		top.createSpan({ cls: "np-file-name", text: ext === "md" ? f.basename : f.name });
		if (isOpen) top.createSpan({ cls: "np-file-badge", text: "Open" });

		const meta = body.createDiv({ cls: "np-file-meta" });
		const cached = this.stats.get(f.path);
		const langName = cached && cached.mtime === f.stat.mtime ? getLanguage(cached.language).name : getLanguage(lang).name;
		const parts = [langName, formatSize(f.stat.size)];
		const linesSpan = () => (cached && cached.mtime === f.stat.mtime ? `${cached.lines} line${cached.lines === 1 ? "" : "s"}` : "");
		const metaText = meta.createSpan();
		const setMeta = () => metaText.setText([...parts, linesSpan(), relativeTime(f.stat.mtime)].filter(Boolean).join(" · "));
		setMeta();
		if (this.scope === "vault" && f.parent && f.parent.path !== "/") body.createDiv({ cls: "np-file-path", text: f.parent.path });

		row.setAttr(
			"aria-label",
			`${f.path}\nModified ${new Date(f.stat.mtime).toLocaleString()}\nCreated ${new Date(f.stat.ctime).toLocaleString()}`
		);
		row.setAttr("data-tooltip-position", "left");

		const more = row.createDiv({ cls: "np-file-more clickable-icon", attr: { "aria-label": "More" } });
		setIcon(more, "more-vertical");

		row.addEventListener("click", (e) => {
			if ((e.target as HTMLElement).closest(".np-file-more")) return;
			void this.openDefault(f);
		});
		const menu = (e: MouseEvent) => {
			e.preventDefault();
			e.stopPropagation();
			this.showFileMenu(e, f);
		};
		more.addEventListener("click", menu);
		row.addEventListener("contextmenu", menu);

		// Lazily count lines/words (cached by mtime).
		if (!(cached && cached.mtime === f.stat.mtime) && f.stat.size < 2_000_000) {
			void this.plugin.app.vault.cachedRead(f).then((text) => {
				const parsed = this.plugin.parseFile(f, text);
				const st: Stats = {
					mtime: f.stat.mtime,
					lines: parsed.content ? parsed.content.split("\n").length : 0,
					words: parsed.content.trim() ? parsed.content.trim().split(/\s+/).length : 0,
					language: parsed.language,
				};
				this.stats.set(f.path, st);
				parts[0] = getLanguage(st.language).name;
				metaText.setText([...parts, `${st.lines} line${st.lines === 1 ? "" : "s"}`, relativeTime(f.stat.mtime)].join(" · "));
			});
		}
	}

	private async openInNotepad(f: TFile) {
		await this.view.openFile(f);
		this.close();
	}

	/** Row click: follow the "Open files with" setting. */
	private async openDefault(f: TFile) {
		const target = this.plugin.settings.openTarget;
		if (target === "sidebar") return this.openInNotepad(f);
		await this.plugin.router.open(f);
	}

	private showFileMenu(evt: MouseEvent, f: TFile) {
		const app = this.plugin.app;
		const m = newMenu();
		m.addItem((i) => i.setTitle("Open in notepad").setIcon(appIcon()).onClick(() => this.openInNotepad(f)));
		if (f.extension.toLowerCase() === "md")
			m.addItem((i) => i.setTitle("Open in Obsidian").setIcon("file-symlink").onClick(() => app.workspace.getLeaf("tab").openFile(f)));
		const target = this.plugin.settings.openTarget;
		if (Platform.isDesktopApp && target !== "system")
			m.addItem((i) => i.setTitle("Open in default app").setIcon("external-link").onClick(() => this.plugin.router.open(f, "system")));
		if (f.extension.toLowerCase() !== "md")
			m.addItem((i) => i.setTitle("Convert to Obsidian note (.md)").setIcon("file-text").onClick(() => this.plugin.convertToNote(f)));
		m.addSeparator();
		m.addItem((i) =>
			i.setTitle("Copy reference").setIcon("link").onClick(async () => {
				const link = app.fileManager.generateMarkdownLink(f, "");
				await navigator.clipboard.writeText(link);
				new Notice(`Copied ${link}`);
			})
		);
		m.addItem((i) =>
			i.setTitle("Copy path").setIcon("link").onClick(async () => {
				await navigator.clipboard.writeText(f.path);
				new Notice("Path copied");
			})
		);
		m.addItem((i) =>
			i.setTitle("Rename…").setIcon("pencil").onClick(async () => {
				const name = await prompt(app, { heading: "Rename file", label: "Name", value: f.name, cta: "Rename" });
				if (!name || name === f.name) return;
				const finalName = /\.[A-Za-z0-9]+$/.test(name) ? name : `${name}.${f.extension}`;
				const target = normalizePath(`${f.parent?.path ?? ""}/${this.plugin.sanitizeName(finalName)}`);
				if (app.vault.getAbstractFileByPath(target)) return void new Notice(`${target} already exists`);
				await app.fileManager.renameFile(f, target);
			})
		);
		m.addSeparator();
		m.addItem((i) =>
			i
				.setTitle("Delete")
				.setIcon("trash-2")
				.setWarning(true)
				.onClick(async () => {
					const ok = await choose(app, "Delete file", `Move "${f.name}" to the trash?`, [
						{ id: "cancel", label: "Cancel" },
						{ id: "delete", label: "Delete", warning: true },
					]);
					if (ok === "delete") await app.fileManager.trashFile(f);
				})
		);
		m.showAtMouseEvent(evt);
	}
}
