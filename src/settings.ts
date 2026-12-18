import { App, Platform, PluginSettingTab, Setting } from "obsidian";
import { EXTERNAL_TARGETS, OPEN_TARGETS, OpenTarget } from "./open-router";
import { detectAllExtensions, enableDetectAllExtensions, openSettingsTab, syncState } from "./compat";
import type NotepadSidebarPlugin from "./main";
import { LANGUAGES } from "./languages";

export type ColorScheme = "obsidian" | "npp-classic" | "monokai" | "solarized-dark" | "solarized-light" | "high-contrast";
export type SaveFormat = "markdown" | "native";

export interface NotepadSettings {
	// Appearance
	colorScheme: ColorScheme;
	fontFamily: string;
	fontSize: number;
	lineHeight: number;
	// Editor
	showLineNumbers: boolean;
	wordWrap: boolean;
	tabSize: number;
	indentWithTabs: boolean;
	highlightActiveLine: boolean;
	bracketMatching: boolean;
	autoCloseBrackets: boolean;
	showFoldGutter: boolean;
	showWhitespace: boolean;
	defaultLanguage: string;
	// Saving
	notesFolder: string;
	saveFormat: SaveFormat;
	autoSaveLinked: boolean;
	confirmCloseUnsaved: boolean;
	newTabPrefix: string;
	showStatusBar: boolean;
	// Opening files
	openTarget: OpenTarget;
	openTextFiles: boolean;
	openNotesFolderNotes: boolean;
	// Non-Markdown files
	showFormatTips: boolean;
	// Editor extras
	wordCompletion: boolean;
	showMinimap: boolean;
	inlineImages: boolean;
	defaultEol: "LF" | "CRLF";
	// Daily note
	dailyHeading: string;
	dailyAddHeader: boolean;
	dailyTimeFormat: string;
	dailyOpenAfter: boolean;
}

export const DEFAULT_SETTINGS: NotepadSettings = {
	colorScheme: "obsidian",
	fontFamily: "",
	fontSize: 14,
	lineHeight: 1.5,
	showLineNumbers: true,
	wordWrap: false,
	tabSize: 4,
	indentWithTabs: false,
	highlightActiveLine: true,
	bracketMatching: true,
	autoCloseBrackets: true,
	showFoldGutter: true,
	showWhitespace: false,
	defaultLanguage: "plaintext",
	notesFolder: "Notepad",
	saveFormat: "markdown",
	autoSaveLinked: false,
	confirmCloseUnsaved: true,
	newTabPrefix: "new",
	showStatusBar: true,
	openTarget: "sidebar",
	openTextFiles: true,
	openNotesFolderNotes: true,
	showFormatTips: true,
	wordCompletion: true,
	showMinimap: false,
	inlineImages: true,
	defaultEol: "LF",
	dailyHeading: "",
	dailyAddHeader: true,
	dailyTimeFormat: "HH:mm",
	dailyOpenAfter: false,
};

export const COLOR_SCHEMES: Record<ColorScheme, string> = {
	obsidian: "Follow Obsidian theme",
	"npp-classic": "Notepad++ classic (light)",
	monokai: "Monokai (dark)",
	"solarized-dark": "Solarized dark",
	"solarized-light": "Solarized light",
	"high-contrast": "High contrast (dark)",
};

export class NotepadSettingTab extends PluginSettingTab {
	private pendingFolder = "";

	constructor(app: App, private plugin: NotepadSidebarPlugin) {
		super(app, plugin);
	}

	hide(): void {
		// Settings closed while the folder field still had focus.
		void this.plugin.changeNotesFolder(this.pendingFolder);
	}

	/** Status and fixes for the Obsidian settings that hide or skip non-Markdown files. */
	private renderFormatSection(containerEl: HTMLElement) {
		const s = this.plugin.settings;
		const app = this.app;
		const box = containerEl.createDiv({ cls: "np-settings-callout" });
		box.createDiv({ cls: "np-settings-callout-title", text: "Non-Markdown files (.txt, .sh, .sql…)" });
		box.createDiv({
			cls: "setting-item-description",
			text:
				"Obsidian treats these differently from notes. Your file explorer hides them unless Detect all file extensions is on, " +
				"and Obsidian Sync only copies them to other devices when Other file types is on. Saving as an Obsidian note (.md) avoids both.",
		});

		const detect = detectAllExtensions(app);
		new Setting(box)
			.setName("Detect all file extensions")
			.setDesc(
				detect === true
					? "On. Non-Markdown files show in the file explorer on this device."
					: detect === false
					? "Off on this device. Non-Markdown files are hidden from the file explorer."
					: "Couldn't read this setting. Check Settings → Files and links."
			)
			.addButton((b) => {
				if (detect === false)
					b.setButtonText("Turn on").setCta().onClick(() => {
						if (!enableDetectAllExtensions(app)) openSettingsTab(app, "file");
						this.display();
					});
				else b.setButtonText("Open Files and links").onClick(() => openSettingsTab(app, "file"));
			});

		const sync = syncState(app);
		new Setting(box)
			.setName("Obsidian Sync: Other file types")
			.setDesc(
				sync === "not-used"
					? "Obsidian Sync isn't on, so this doesn't apply. Other sync tools (iCloud, Git…) copy every file."
					: sync === "other-on"
					? "On. Non-Markdown files sync to your other devices."
					: sync === "other-off"
					? "Off. Non-Markdown files stay on this device. Turn it on under Selective sync on every device."
					: "Couldn't read this setting. Check Settings → Sync → Selective sync → Other file types on every device."
			)
			.addButton((b) => {
				b.setButtonText("Open Sync settings").onClick(() => openSettingsTab(app, "sync"));
				if (sync === "not-used") b.setDisabled(true);
				if (sync === "other-off") b.setCta();
			});

		new Setting(box)
			.setName("Show tips about non-Markdown files")
			.setDesc("Warn in the save dialog, after saving and in the notes directory when these files would be hidden or not synced.")
			.addToggle((tg) =>
				tg.setValue(s.showFormatTips).onChange(async (v) => {
					s.showFormatTips = v;
					await this.plugin.saveSettings();
				})
			);
	}

	display(): void {
		const { containerEl } = this;
		const s = this.plugin.settings;
		const save = async () => {
			await this.plugin.saveSettings();
		};
		containerEl.empty();

		new Setting(containerEl).setName("Appearance").setHeading();

		new Setting(containerEl)
			.setName("Color scheme")
			.setDesc("Syntax colours and editor background. 'Follow Obsidian' uses your current theme's code colours.")
			.addDropdown((d) => {
				for (const [k, v] of Object.entries(COLOR_SCHEMES)) d.addOption(k, v);
				d.setValue(s.colorScheme).onChange(async (v) => {
					s.colorScheme = v as ColorScheme;
					await save();
				});
			});

		new Setting(containerEl)
			.setName("Font family")
			.setDesc("Any CSS font list, e.g. 'JetBrains Mono, Consolas, monospace'. Leave empty to use Obsidian's monospace font.")
			.addText((txt) =>
				txt.setPlaceholder("Obsidian monospace font").setValue(s.fontFamily).onChange(async (v) => {
					s.fontFamily = v.trim();
					await save();
				})
			);

		new Setting(containerEl)
			.setName("Font size")
			.setDesc("In pixels.")
			.addSlider((sl) =>
				sl.setLimits(9, 28, 1).setValue(s.fontSize).onChange(async (v) => {
					s.fontSize = v;
					await save();
				})
			);

		new Setting(containerEl)
			.setName("Line height")
			.addSlider((sl) =>
				sl.setLimits(1.0, 2.2, 0.1).setValue(s.lineHeight).onChange(async (v) => {
					s.lineHeight = Math.round(v * 10) / 10;
					await save();
				})
			);

		new Setting(containerEl).setName("Editor").setHeading();

		const toggle = (name: string, desc: string, key: keyof NotepadSettings) =>
			new Setting(containerEl)
				.setName(name)
				.setDesc(desc)
				.addToggle((tg) =>
					tg.setValue(s[key] as boolean).onChange(async (v) => {
						(s[key] as boolean) = v;
						await save();
					})
				);

		toggle("Line numbers", "Show the line-number gutter.", "showLineNumbers");
		toggle("Word wrap", "Wrap long lines instead of scrolling horizontally.", "wordWrap");
		toggle("Highlight current line", "", "highlightActiveLine");
		toggle("Bracket matching", "Highlight the matching bracket under the cursor.", "bracketMatching");
		toggle("Auto-close brackets and quotes", "", "autoCloseBrackets");
		toggle("Fold gutter", "Show fold arrows for indented blocks.", "showFoldGutter");
		toggle("Show whitespace", "Render spaces and tabs as faint dots and arrows.", "showWhitespace");

		new Setting(containerEl)
			.setName("Tab size")
			.addDropdown((d) => {
				for (const n of [2, 3, 4, 8]) d.addOption(String(n), String(n));
				d.setValue(String(s.tabSize)).onChange(async (v) => {
					s.tabSize = parseInt(v, 10);
					await save();
				});
			});

		toggle("Indent with tabs", "Insert a tab character instead of spaces when indenting.", "indentWithTabs");

		new Setting(containerEl)
			.setName("Default language")
			.setDesc("Syntax used for new tabs.")
			.addDropdown((d) => {
				for (const l of LANGUAGES) d.addOption(l.id, l.name);
				d.setValue(s.defaultLanguage).onChange(async (v) => {
					s.defaultLanguage = v;
					await save();
				});
			});

		toggle("Status bar", "Show cursor position, counts and language picker under the editor.", "showStatusBar");
		toggle("Word completion", "Suggest words already in the tab as you type (Ctrl+Space to ask). Like Notepad++ auto-completion.", "wordCompletion");
		toggle("Minimap", "Show a zoomed-out overview of the tab on the right edge. Best in a wide pane.", "showMinimap");
		toggle(
			"Show images inline",
			"Show pictures in place of image links like ![[photo.png]]. Put the cursor on one to edit the link. Pasted or dropped images are saved to your attachment folder either way.",
			"inlineImages",
		);
		new Setting(containerEl)
			.setName("Line endings for new tabs")
			.setDesc("Files you open keep their own line endings; change them from the status bar.")
			.addDropdown((d) =>
				d
					.addOption("LF", "LF (Linux, macOS)")
					.addOption("CRLF", "CRLF (Windows)")
					.setValue(s.defaultEol)
					.onChange(async (v) => {
						s.defaultEol = v as "LF" | "CRLF";
						await save();
					})
			);

		new Setting(containerEl).setName("Opening files").setHeading();

		new Setting(containerEl)
			.setName("Open files with")
			.setDesc(
				"Where files open when you click them in Obsidian's file explorer or the notes directory. " +
					"Ctrl/Cmd-click in the file explorer always opens a file the usual Obsidian way."
			)
			.addDropdown((d) => {
				for (const [k, v] of Object.entries(OPEN_TARGETS)) {
					if (!Platform.isDesktopApp && EXTERNAL_TARGETS.includes(k as OpenTarget)) continue;
					d.addOption(k, v);
				}
				d.setValue(s.openTarget).onChange(async (v) => {
					s.openTarget = v as OpenTarget;
					await save();
					this.display();
				});
			});

		if (s.openTarget !== "obsidian") {
			toggle(
				"Text and code files",
				"Files like .txt, .log, .sh, .json and .sql anywhere in the vault. Obsidian normally hands these to your system's default app.",
				"openTextFiles"
			);
			toggle(
				"Notes in the notes folder",
				"Markdown notes inside your notes folder. Notes elsewhere in the vault still open in Obsidian as usual.",
				"openNotesFolderNotes"
			);
		}

		new Setting(containerEl).setName("Daily note").setHeading();

		new Setting(containerEl)
			.setName("Append under heading")
			.setDesc(
				"Where \"Append to today's daily note\" adds text, e.g. \"## Notepad\". The heading is created if it's missing. " +
					"Leave empty to add to the end of the note. Uses your Daily notes (or Periodic Notes) date format, folder and template."
			)
			.addText((txt) =>
				txt.setPlaceholder("End of note").setValue(s.dailyHeading).onChange(async (v) => {
					s.dailyHeading = v;
					await save();
				})
			);
		toggle("Add a time and title line", "Puts e.g. \"**14:05** · rotate-logs\" above each appended block, linking the file if the tab is saved.", "dailyAddHeader");
		new Setting(containerEl)
			.setName("Time format")
			.setDesc("Moment.js format for that line, e.g. HH:mm or h:mm A.")
			.addText((txt) =>
				txt.setPlaceholder("HH:mm").setValue(s.dailyTimeFormat).onChange(async (v) => {
					s.dailyTimeFormat = v.trim() || "HH:mm";
					await save();
				})
			);
		toggle("Open the daily note after appending", "", "dailyOpenAfter");

		new Setting(containerEl).setName("Tabs & saving").setHeading();

		new Setting(containerEl)
			.setName("Notes folder")
			.setDesc(
				"Vault folder where notepad tabs are saved. Changing it renames the existing folder in your vault and updates links to the notes inside. " +
					"If a folder with the new name already exists, new saves go there instead and the old folder is left alone."
			)
			.addText((txt) => {
				this.pendingFolder = s.notesFolder;
				txt.setPlaceholder("Notepad").setValue(s.notesFolder).onChange((v) => (this.pendingFolder = v));
				const commit = async () => {
					const final = await this.plugin.changeNotesFolder(this.pendingFolder);
					this.pendingFolder = final;
					if (txt.getValue() !== final) txt.setValue(final);
				};
				txt.inputEl.addEventListener("blur", () => void commit());
				txt.inputEl.addEventListener("keydown", (e) => {
					if (e.key === "Enter") {
						e.preventDefault();
						txt.inputEl.blur();
					}
				});
			});

		new Setting(containerEl)
			.setName("Save format")
			.setDesc(
				"Markdown: saves as .md notes (code is wrapped in a fenced block so Obsidian renders it). " +
					"Native: saves with the language's own extension (.py, .sh, .json…)."
			)
			.addDropdown((d) =>
				d
					.addOption("markdown", "Markdown note (.md)")
					.addOption("native", "Native extension")
					.setValue(s.saveFormat)
					.onChange(async (v) => {
						s.saveFormat = v as SaveFormat;
						await save();
					})
			);

		this.renderFormatSection(containerEl);

		toggle(
			"Auto-save linked files",
			"Once a tab has been saved to a file, keep writing changes to it automatically. Unsaved tabs always persist between sessions either way.",
			"autoSaveLinked"
		);
		toggle("Confirm before closing unsaved tabs", "", "confirmCloseUnsaved");

		new Setting(containerEl)
			.setName("New tab name")
			.setDesc("Prefix for new tabs, numbered like Notepad++ (new 1, new 2…).")
			.addText((txt) =>
				txt.setValue(s.newTabPrefix).onChange(async (v) => {
					s.newTabPrefix = v.trim() || "new";
					await save();
				})
			);
	}
}
