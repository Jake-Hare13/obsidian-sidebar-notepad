import { AbstractInputSuggest, App, FuzzyMatch, FuzzySuggestModal, Modal, TFile, TFolder, normalizePath, setIcon } from "obsidian";
import { LANGUAGES, LangDef, OPENABLE_EXTENSIONS } from "./languages";
import { detectAllExtensions, enableDetectAllExtensions, nonMarkdownProblems, openSettingsTab, syncState } from "./compat";

// ───────────────────────────── helpers ─────────────────────────────

function buttonRow(parent: HTMLElement) {
	return parent.createDiv({ cls: "modal-button-container np-modal-buttons" });
}

function field(parent: HTMLElement, label: string) {
	const wrap = parent.createDiv({ cls: "np-field" });
	wrap.createEl("label", { cls: "np-field-label", text: label });
	return wrap;
}

// ───────────────────────────── folder suggest ─────────────────────────────

export class FolderSuggest extends AbstractInputSuggest<TFolder> {
	constructor(app: App, private input: HTMLInputElement, private onPick: () => void) {
		super(app, input);
	}
	getSuggestions(query: string): TFolder[] {
		const q = query.toLowerCase();
		return this.app.vault
			.getAllLoadedFiles()
			.filter((f): f is TFolder => f instanceof TFolder && f.path.toLowerCase().includes(q))
			.sort((a, b) => a.path.length - b.path.length)
			.slice(0, 50);
	}
	renderSuggestion(folder: TFolder, el: HTMLElement) {
		el.setText(folder.path === "/" ? "/" : folder.path);
	}
	selectSuggestion(folder: TFolder) {
		this.input.value = folder.path === "/" ? "" : folder.path;
		this.input.dispatchEvent(new Event("input"));
		this.onPick();
		this.close();
	}
}

// ───────────────────────────── save modal ─────────────────────────────

export interface SaveModalOptions {
	heading: string;
	name: string;
	folder: string;
	defaultFormat: "markdown" | "native";
	language: LangDef;
	/** Path the tab is already linked to (saving there is not an overwrite). */
	currentPath: string | null;
	sanitize: (s: string) => string;
	/** Warn when a non-Markdown format would be hidden or not synced. */
	showFormatTips: boolean;
}

export class SaveModal extends Modal {
	private done = false;
	private name: string;
	private folder: string;
	private format: "markdown" | "native";
	private pathEl!: HTMLElement;
	private warnEl!: HTMLElement;
	private errorEl!: HTMLElement;
	private hintEl!: HTMLElement;
	private formatWarnEl!: HTMLElement;
	private saveBtn!: HTMLButtonElement;
	private nameInput!: HTMLInputElement;
	private extChip!: HTMLElement;

	constructor(app: App, private o: SaveModalOptions, private resolve: (path: string | null) => void) {
		super(app);
		this.name = o.name;
		this.folder = o.folder;
		this.format = o.defaultFormat;
	}

	private get nativeExt() {
		return this.o.language.ext[0] || "txt";
	}
	private get ext() {
		return this.format === "markdown" ? "md" : this.nativeExt;
	}
	private get path() {
		const name = this.o.sanitize(this.name.replace(/\.[A-Za-z0-9]+$/, ""));
		const folder = this.folder.trim().replace(/^\/+|\/+$/g, "");
		return normalizePath(`${folder ? folder + "/" : ""}${name}.${this.ext}`);
	}

	onOpen() {
		this.modalEl.addClass("np-modal", "np-save-modal");
		this.titleEl.setText(this.o.heading);
		const c = this.contentEl;

		// Name + extension chip
		const nameField = field(c, "Name");
		const nameRow = nameField.createDiv({ cls: "np-input-row" });
		this.nameInput = nameRow.createEl("input", { type: "text", cls: "np-input", attr: { spellcheck: "false" } });
		this.nameInput.value = this.name;
		this.extChip = nameRow.createSpan({ cls: "np-ext-chip" });
		this.nameInput.addEventListener("input", () => {
			this.name = this.nameInput.value;
			this.errorEl.empty();
			this.update();
		});
		this.errorEl = nameField.createDiv({ cls: "np-field-error" });

		// Folder with suggestions
		const folderField = field(c, "Folder");
		const folderRow = folderField.createDiv({ cls: "np-input-row" });
		const folderIcon = folderRow.createSpan({ cls: "np-input-icon" });
		setIcon(folderIcon, "folder");
		const folderInput = folderRow.createEl("input", { type: "text", cls: "np-input", attr: { spellcheck: "false", placeholder: "Vault root" } });
		folderInput.value = this.folder;
		folderInput.addEventListener("input", () => {
			this.folder = folderInput.value;
			this.update();
		});
		new FolderSuggest(this.app, folderInput, () => this.update());

		// Format (only when the two choices differ)
		if (this.nativeExt !== "md") {
			const fmtField = field(c, "Format");
			const seg = fmtField.createDiv({ cls: "np-seg np-seg-wide" });
			const isText = this.o.language.id === "plaintext";
			const opts: { id: "markdown" | "native"; label: string }[] = [
				{ id: "markdown", label: "Obsidian note (.md)" },
				{ id: "native", label: isText ? "Text file (.txt)" : `${this.o.language.name} file (.${this.nativeExt})` },
			];
			for (const opt of opts) {
				const b = seg.createEl("button", { text: opt.label, cls: "np-seg-btn" });
				if (opt.id === this.format) b.addClass("is-active");
				b.addEventListener("click", () => {
					this.format = opt.id;
					seg.querySelectorAll(".np-seg-btn").forEach((x) => x.removeClass("is-active"));
					b.addClass("is-active");
					this.update();
				});
			}
			this.hintEl = fmtField.createDiv({ cls: "np-field-hint" });
		} else {
			this.hintEl = c.createDiv({ cls: "np-field-hint" });
		}

		this.formatWarnEl = c.createDiv({ cls: "np-format-warn" });

		// Destination preview
		const dest = c.createDiv({ cls: "np-dest" });
		const destIcon = dest.createSpan({ cls: "np-dest-icon" });
		setIcon(destIcon, "file-check");
		const destText = dest.createDiv();
		destText.createDiv({ cls: "np-dest-label", text: "Saves to" });
		this.pathEl = destText.createDiv({ cls: "np-dest-path" });
		this.warnEl = c.createDiv({ cls: "np-warn" });

		const buttons = buttonRow(c);
		buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
		this.saveBtn = buttons.createEl("button", { text: "Save", cls: "mod-cta" });
		this.saveBtn.addEventListener("click", () => this.submit());

		this.scope.register([], "Enter", (e) => {
			if ((e.target as HTMLElement)?.closest(".suggestion-container")) return;
			this.submit();
			return false;
		});

		this.update();
		window.setTimeout(() => {
			this.nameInput.focus();
			this.nameInput.select();
		}, 0);
	}

	private update() {
		this.extChip.setText(`.${this.ext}`);
		const path = this.path;
		this.pathEl.setText(path);
		const exists = path !== this.o.currentPath && !!this.app.vault.getAbstractFileByPath(path);
		this.warnEl.empty();
		this.warnEl.toggleClass("is-visible", exists);
		if (exists) {
			setIcon(this.warnEl.createSpan(), "alert-triangle");
			this.warnEl.createSpan({ text: "A file with this name already exists. Saving will replace it." });
		}
		this.saveBtn.setText(exists ? "Replace" : "Save");
		this.saveBtn.toggleClass("mod-warning", exists);
		this.saveBtn.toggleClass("mod-cta", !exists);

		const lang = this.o.language;
		const code = lang.id !== "markdown" && lang.id !== "plaintext";
		if (this.format === "markdown") {
			this.hintEl.setText(
				code
					? `Saved as a regular note, with the code inside a ${lang.name} code block so it renders with highlighting in Obsidian.`
					: "Saved as a regular note you can open, link to and search in Obsidian."
			);
		} else {
			this.hintEl.setText(`Saved as a raw .${this.ext} file, exactly as typed.`);
		}
		this.renderFormatWarning();
	}

	private renderFormatWarning() {
		const el = this.formatWarnEl;
		el.empty();
		const problems = this.format === "native" && this.o.showFormatTips ? nonMarkdownProblems(this.app) : [];
		el.toggleClass("is-visible", problems.length > 0);
		if (!problems.length) return;
		setIcon(el.createSpan({ cls: "np-format-warn-icon" }), "info");
		const body = el.createDiv();
		body.createDiv({ text: `On this setup, .${this.ext} files are ${problems.join(" and ")}.` });
		const actions = body.createDiv({ cls: "np-format-warn-actions" });
		const link = (text: string, run: () => void) => {
			const a = actions.createEl("a", { text, href: "#" });
			a.addEventListener("click", (e) => {
				e.preventDefault();
				run();
			});
		};
		link("Save as a note instead", () => {
			this.format = "markdown";
			this.modalEl.querySelectorAll(".np-seg-btn").forEach((b, i) => b.toggleClass("is-active", i === 0));
			this.update();
		});
		if (detectAllExtensions(this.app) === false)
			link("Show them in the file explorer", () => {
				if (!enableDetectAllExtensions(this.app)) openSettingsTab(this.app, "file");
				this.update();
			});
		if (syncState(this.app) === "other-off" || syncState(this.app) === "unknown")
			link("Open Sync settings", () => openSettingsTab(this.app, "sync"));
	}

	private submit() {
		if (!this.name.trim()) {
			this.errorEl.setText("Enter a name");
			this.nameInput.focus();
			return;
		}
		this.done = true;
		this.resolve(this.path);
		this.close();
	}

	onClose() {
		this.contentEl.empty();
		if (!this.done) this.resolve(null);
	}
}

export function askSavePath(app: App, o: SaveModalOptions): Promise<string | null> {
	return new Promise((res) => new SaveModal(app, o, res).open());
}

// ───────────────────────────── text prompt ─────────────────────────────

export class PromptModal extends Modal {
	private done = false;
	constructor(
		app: App,
		private o: { heading: string; label: string; value: string; cta: string; description?: string },
		private resolve: (v: string | null) => void
	) {
		super(app);
	}
	onOpen() {
		this.modalEl.addClass("np-modal");
		this.titleEl.setText(this.o.heading);
		if (this.o.description) this.contentEl.createDiv({ cls: "np-field-hint np-modal-desc", text: this.o.description });
		const f = field(this.contentEl, this.o.label);
		const input = f.createEl("input", { type: "text", cls: "np-input", attr: { spellcheck: "false" } });
		input.value = this.o.value;
		const err = f.createDiv({ cls: "np-field-error" });
		input.addEventListener("input", () => err.empty());
		const submit = () => {
			const v = input.value.trim();
			if (!v) {
				err.setText("Enter a name");
				return;
			}
			this.done = true;
			this.resolve(v);
			this.close();
		};
		const buttons = buttonRow(this.contentEl);
		buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
		buttons.createEl("button", { text: this.o.cta, cls: "mod-cta" }).addEventListener("click", submit);
		this.scope.register([], "Enter", () => (submit(), false));
		window.setTimeout(() => {
			input.focus();
			const dot = input.value.lastIndexOf(".");
			input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
		}, 0);
	}
	onClose() {
		this.contentEl.empty();
		if (!this.done) this.resolve(null);
	}
}

export function prompt(app: App, o: { heading: string; label: string; value: string; cta: string; description?: string }) {
	return new Promise<string | null>((res) => new PromptModal(app, o, res).open());
}

// ───────────────────────────── choice / confirm ─────────────────────────────

export interface Choice {
	id: string;
	label: string;
	cta?: boolean;
	warning?: boolean;
}

export class ChoiceModal extends Modal {
	private chosen: string | null = null;
	constructor(app: App, private heading: string, private message: string, private buttons: Choice[], private resolve: (v: string | null) => void) {
		super(app);
	}
	onOpen() {
		this.modalEl.addClass("np-modal");
		this.titleEl.setText(this.heading);
		this.contentEl.createDiv({ cls: "np-modal-desc", text: this.message });
		const row = buttonRow(this.contentEl);
		for (const b of this.buttons) {
			const btn = row.createEl("button", { text: b.label });
			if (b.cta) btn.addClass("mod-cta");
			if (b.warning) btn.addClass("mod-warning");
			btn.addEventListener("click", () => {
				this.chosen = b.id;
				this.close();
			});
		}
	}
	onClose() {
		this.contentEl.empty();
		this.resolve(this.chosen);
	}
}

export function choose(app: App, heading: string, message: string, buttons: Choice[]): Promise<string | null> {
	return new Promise((res) => new ChoiceModal(app, heading, message, buttons, res).open());
}

// ───────────────────────────── pickers ─────────────────────────────

export class OpenFileModal extends FuzzySuggestModal<TFile> {
	constructor(app: App, private onPick: (f: TFile) => void) {
		super(app);
		this.setPlaceholder("Open a vault file in the notepad…");
	}
	getItems(): TFile[] {
		return this.app.vault
			.getFiles()
			.filter((f) => OPENABLE_EXTENSIONS.has(f.extension.toLowerCase()))
			.sort((a, b) => b.stat.mtime - a.stat.mtime);
	}
	getItemText(f: TFile): string {
		return f.path;
	}
	onChooseItem(f: TFile): void {
		this.onPick(f);
	}
}

export class LanguageModal extends FuzzySuggestModal<LangDef> {
	constructor(app: App, private current: string, private onPick: (id: string) => void) {
		super(app);
		this.setPlaceholder("Set syntax language…");
		this.modalEl.addClass("np-lang-modal");
	}
	getItems(): LangDef[] {
		const cur = LANGUAGES.find((l) => l.id === this.current);
		return cur ? [cur, ...LANGUAGES.filter((l) => l !== cur)] : LANGUAGES;
	}
	getItemText(l: LangDef): string {
		return `${l.name} ${l.ext.join(" ")}`;
	}
	renderSuggestion(m: FuzzyMatch<LangDef>, el: HTMLElement) {
		const l = m.item;
		el.addClass("np-lang-row");
		const check = el.createSpan({ cls: "np-lang-check" });
		if (l.id === this.current) setIcon(check, "check");
		el.createSpan({ cls: "np-lang-name", text: l.name });
		el.createSpan({ cls: "np-lang-ext", text: l.ext.map((e) => "." + e).join("  ") });
	}
	onChooseItem(l: LangDef): void {
		this.onPick(l.id);
	}
}
