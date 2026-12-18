# Notepad Sidebar for Obsidian

A Notepad++-style tabbed scratchpad that lives in Obsidian's sidebar. Tabs survive restarts whether you saved them or not, and you can split the notepad to work on two tabs at once. You get proper syntax highlighting for 35 languages, and you can save to a notes folder in your vault whenever a scratch tab turns into something worth keeping.

![Notepad Sidebar: editor, reading view and notes directory](docs/images/hero.png)

## Contents

- [Features](#features)
- [Installation](#installation)
- [Updating](#updating)
- [Getting started](#getting-started)
- [Using the notepad](#using-the-notepad)
- [Notepad++ tools](#notepad-tools)
- [Split view](#split-view)
- [Opening files from Obsidian](#opening-files-from-obsidian)
- [Settings](#settings)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Where your data lives](#where-your-data-lives)
- [Building from source](#building-from-source)
- [Publishing a release](#publishing-a-release)
- [Troubleshooting](#troubleshooting)

## Features

- **Split view**: two tabs at once, stacked or side by side, with a draggable divider.
- **Persistent tabs, like Notepad++.** Unsaved tabs come back after a restart, along with their cursor position, scroll position and language.
- **Syntax highlighting** for 35 languages: Bash, PowerShell, Python, JavaScript/TypeScript, JSON, YAML, TOML, INI, XML/HTML, CSS, SQL (standard, PL/SQL, PostgreSQL, MySQL), Go, Rust, C/C++, C#, Java, Kotlin, Groovy/Jenkinsfile, Dockerfile, Nginx, Diff, log files and more.
- **Six colour schemes**: Follow Obsidian, Notepad++ classic, Monokai, Solarized dark and light, and High contrast. Font, size and line height are adjustable too.
- **Save to a notes folder** as Obsidian notes (`.md`) or as plain files with the language's own extension (`.txt`, `.sh`, `.sql`…).
- **Notes directory panel** listing every saved note with its language, size, line count and when it was last changed.
- **Source / Reading toggle** that renders Markdown tabs with Obsidian's own renderer.
- **Copy reference**: copies a `[[link]]` to the tab's file, ready to paste into any note.
- **Open files from Obsidian in the notepad**: text and code files from the file explorer and from links open in a tab, or in your system's default app if you prefer.
- **Notepad++ tools**: highlight words in five colours, bookmarks, compare two tabs, find in all tabs, line operations (sort, dedupe, trim, join), case conversion, JSON/XML/SQL formatting, Base64/URL encoding, go to line, follow mode for logs, CRLF/LF line endings, word completion and a minimap.
- A full code editor: multi-cursor, rectangular selection, find and replace (with match case, whole word and regex), folding, bracket matching, and per-tab undo history.

## Installation

The plugin is three files: `main.js`, `manifest.json` and `styles.css`. Pick whichever install method suits you.

### Option 1: Manual install (any vault)

1. Download `notepad-sidebar-<version>.zip` from the [Releases](https://github.com/Jake-Hare13/obsidian-sidebar-notepad/releases) page and unzip it. You should get a folder named `notepad-sidebar` containing the three files.
2. In Obsidian, open **Settings → Community plugins**. If **Restricted mode** is on, turn it off.
3. Click the **folder icon** next to *Installed plugins*. This opens `<your vault>/.obsidian/plugins/`, creating it if needed.
4. Copy the whole `notepad-sidebar` folder in, so you end up with:

   ```text
   <your vault>/
   └── .obsidian/
       └── plugins/
           └── notepad-sidebar/
               ├── main.js
               ├── manifest.json
               └── styles.css
   ```

5. Back in Obsidian, click the **refresh icon** next to *Installed plugins*, then switch on **Notepad Sidebar**.

> **Tip:** the `.obsidian` folder is hidden on macOS and Linux. The folder icon in step 3 opens it for you.

### Option 2: BRAT (auto-updates)

Use the [BRAT](https://github.com/TfTHacker/obsidian42-brat) community plugin to install from this repository and get updates automatically:

1. Install and enable **BRAT** from *Settings → Community plugins → Browse*.
2. Run **BRAT: Add a beta plugin for testing** from the command palette.
3. Enter `Jake-Hare13/obsidian-sidebar-notepad`.
4. Enable **Notepad Sidebar** under *Community plugins*.

### Option 3: Build it yourself

See [Building from source](#building-from-source), then copy the three output files into `.obsidian/plugins/notepad-sidebar/` as in Option 1.

### Mobile

The plugin works on Obsidian for iOS and Android. Put the same `notepad-sidebar` folder in the phone's copy of the vault at `.obsidian/plugins/`, using your sync tool or a file manager, then enable it in the app. Opening files in the system default app and downloading a copy are desktop-only.

## Updating

Replace **only** `main.js`, `manifest.json` and `styles.css` in `.obsidian/plugins/notepad-sidebar/`. Then turn the plugin off and on again, or restart Obsidian.

> ⚠️ **Don't delete the whole `notepad-sidebar` folder when updating.** It also holds `data.json`, which stores your settings and every tab you haven't saved to a file. Notes you *have* saved live in your notes folder and are never affected. If you're unsure, copy `data.json` somewhere safe first.

## Getting started

1. Click the **notebook-with-pen icon** in the left ribbon, or run **Notepad Sidebar: Open** from the command palette (`Ctrl/Cmd+P`). The notepad opens in the right sidebar.
2. Start typing in the `new 1` tab. There's nothing to save: it's kept automatically and will be there next time you open Obsidian.
3. Click the language name in the status bar to choose syntax highlighting.
4. When you want a real file, press `Ctrl/Cmd+S` to save it into your notes folder (`Notepad/` by default).

## Using the notepad

### Toolbar

![Toolbar](docs/images/toolbar.png)

From left to right:

| Button | What it does |
| --- | --- |
| Notes directory | Opens the panel listing your saved notes |
| New tab | `Ctrl/Cmd+N` |
| Open file | Pick any text file in the vault to open in a tab (`Ctrl/Cmd+O`) |
| Save | Save to the notes folder (`Ctrl/Cmd+S`) |
| Download | Save a copy to your computer, with the real extension (desktop only) |
| Copy all | Copy the whole tab to the clipboard |
| Copy reference | Copy a `[[link]]` to the tab's file for use in other notes |
| Tools | Lines, case, formatting, highlighting, bookmarks, compare and more (see [Notepad++ tools](#notepad-tools)) |
| Word wrap | Toggle wrapping of long lines |
| Split view | Show two tabs at once (`Ctrl/Cmd+\`) |
| Find | Open or close the find and replace bar (`Ctrl/Cmd+F`) |
| Source / Reading | Switch Markdown tabs between editing and rendered view (`Ctrl/Cmd+E`) |
| More (…) | Save as, rename, duplicate, display options, close tabs, settings |

In a narrow sidebar, the less-used buttons move into the **More** menu instead of wrapping onto a second line.

### Tabs

- Click to switch tabs. Middle-click or **×** closes one; double-click renames it; drag to reorder; right-click for more options.
- An **italic** title with an **orange dot** is a scratch tab that only lives in the notepad session.
- A **red dot** means the tab is saved to a file and has unsaved changes.
- The status bar shows the cursor position, line, word and character counts, the language, and the file the tab is linked to. Click the file path to open it.

### Saving

![Save dialog](docs/images/save-dialog.png)

The first save asks for:

- **Name**: the file name. The extension is added for you.
- **Folder**: defaults to your notes folder and suggests existing folders as you type.
- **Format**:
  - **Obsidian note (.md)**: a regular note you can link, search and open in Obsidian. Code is wrapped in a code block so it renders with highlighting, and it's unwrapped again when you open the note in the notepad.
  - **Native file** (`.sh`, `.sql`, `.txt`…): the raw text with the language's own extension.

The dialog shows the exact path it will write to and warns before replacing an existing file. After the first save the tab is **linked** to the file: `Ctrl/Cmd+S` updates it, and renaming or moving the file in Obsidian is picked up automatically.

> To see non-Markdown files (`.txt`, `.sh`…) in Obsidian's file explorer, turn on **Settings → Files and links → Detect all file extensions**.

### Notes directory

![Notes directory panel](docs/images/notes-directory.png)

Click the first toolbar button to list everything in your notes folder, or switch to **Whole vault**. Each file shows its language, size, line count and when it was last modified, with an **Open** badge if it's already in a tab. You can:

- filter by name or path
- sort by modified date, created date, name or size
- click a file to open it (see [Opening files from Obsidian](#opening-files-from-obsidian))
- right-click, or use the **⋮** button, to open in Obsidian, copy a reference, copy the path, rename or delete

### Source and Reading views

![Source and reading views](docs/images/source-and-reading.png)

Markdown tabs get a **Source / Reading** toggle on the right of the toolbar. Reading view uses Obsidian's own Markdown renderer, so `[[links]]`, callouts and embeds work. Double-click the rendered view, or press `Ctrl/Cmd+E`, to go back to editing.

### Find and replace

![Find and replace](docs/images/find-replace.png)

Press `Ctrl/Cmd+F` or click the magnifying glass.

- **Navigate matches**: the box shows how many there are (*1 of 5*). Step through them with **↑ / ↓**, or with `Enter` / `Shift+Enter`. The select-all button (`Alt+Enter`) puts a cursor on every match.
- **Search options**: the toggles inside the box turn on **match case**, **whole word** and **regular expression**.
- **Replace**: click the **chevron** on the left to show the replace row. Replace one match with `Enter`, or all of them with `Ctrl/Cmd+Alt+Enter`.
- **Closing**: click the magnifying glass again, press `Esc`, or click **×**. Your search and replace text are kept for next time.

### Languages

![Language picker](docs/images/language-picker.png)

Click the language in the status bar and type to filter. The **Log** language highlights timestamps and ERROR / WARN / INFO / DEBUG levels:

![Log highlighting](docs/images/log.png)

### Copy reference

**Copy reference** puts a normal Obsidian link to the tab's file on your clipboard, using your vault's link style (for example `[[standup]]` or `[[Abl-Console.txt]]`). Paste it into any note:

- it shows up in that file's backlinks and the graph
- it updates automatically if the file is renamed
- clicking it opens the file according to your **Open files with** setting

If the tab hasn't been saved yet, you'll be asked to save it first, because a link needs a file to point at. Copy reference is also in the tab's right-click menu and the notes directory menu.

## Notepad++ tools

Open them from the **Tools** button (wrench) in the toolbar, by right-clicking in the editor, or from the command palette. Most also have the same shortcut as in Notepad++.

![Tools menu](docs/images/tools-menu.png)

### Highlight all occurrences (style tokens)

Like Notepad++'s *Style All Occurrences of Token*, you can paint words, phrases or whole blocks of lines in five colours. Each colour can hold as many highlights as you like, and every occurrence in the tab is highlighted, so patterns jump out of logs, queries and configs.

![Five highlight styles on a log file](docs/images/highlight-dark.png)

**How to use it:**

- **Highlight:** put the cursor on a word, or select a phrase, and press **Alt+1** to **Alt+5**. You can also right-click and pick a colour.
- **Same colour, more words:** using a colour again adds to it; earlier highlights in that colour stay.
- **Several lines:** select across lines (a stack trace, a config block) to highlight that whole passage wherever it repeats.
- **Several at once:** with multiple cursors, each cursor's word or selection is highlighted in one go.
- **Matching:** a single word matches whole words only and ignores case. A selected phrase (like `user=jdoe`) matches exactly where it appears.
- **Moving a word:** highlighting a word again with another number moves it to that colour.
- **Clearing:** *Clear this highlight* removes the one under the cursor, *Clear style N* empties one colour, and **Alt+0** clears them all.
- **Jumping:** *Tools → Highlight → Next / Previous highlighted* moves between highlighted words.
- **Saved with the tab:** highlights come back after a restart.

The right-click menu shows what each colour is highlighting and how many matches it has:

![Highlight menu](docs/images/highlight-menu.png)

The colours (turquoise, orange, yellow, purple, green) match Notepad++'s defaults and stay readable in every colour scheme. Here they are in Notepad++ classic and Monokai:

![Highlights in light and Monokai schemes](docs/images/highlight-light-and-monokai.png)

Separately, selecting any text also faintly highlights its other occurrences automatically, like Notepad++'s *Smart Highlighting*.

### Images

Paste or drop a picture into any tab (plain text, Markdown or code) and it shows right in the line, like Obsidian's live preview.

- **Pasting:** the picture is saved to your vault's attachment folder (*Settings → Files and links*), and a link like `![[Pasted image 20261218124501.png]]` goes on the line.
- **Editing the link:** put the cursor on a picture to see its link; move away and the picture comes back.
- **Size:** add a width, `![[photo.png|300]]`. Pictures never get wider than the pane.
- **Link styles:** `![[file.png]]`, `![alt](path/to/file.png)` and web images (`![](https://…)`) all show.
- **Your files stay text:** the note only holds the link, so it stays small, syncs normally, and `.md` notes show the same pictures in Obsidian's own editor.
- **Turning it off:** use *Show images inline* in settings. Pasted pictures are still saved and linked.

### Bookmarks

- **Ctrl/Cmd+F2** (or clicking the gutter left of the line numbers) toggles a bookmark. **F2 / Shift+F2** jump to the next / previous bookmark.
- *Tools → Bookmarks* can bookmark every line matching the find text, copy the bookmarked lines, delete them, or delete every line *without* a bookmark. That's handy for pulling just the ERROR lines out of a log.
- Bookmarks move with your edits and are saved with the tab. The screenshot above shows two bookmarked ERROR lines.

### Compare two tabs

![Comparing two config files](docs/images/compare.png)

*Tools → Compare with…* opens the chosen tab in split view and highlights the differences. If you're already in split view, use *Compare the two panes*.

- **Lines:** removed lines are red in the first pane and added lines green in the second. Changed lines are amber, with the exact characters that differ shaded more strongly.
- **Navigation:** the bar above shows the number of differences and lines changed. **↑ / ↓** jump between differences in both panes.
- **Live:** it updates as you edit. **×** stops comparing.

### Find in all tabs

![Find in all tabs](docs/images/find-all.png)

**Ctrl/Cmd+Shift+F**, or *Tools → Find in all tabs*, searches every open tab at once, with match case, whole word and regex options. Results are grouped by tab; click one to jump to it. It starts with your selection or the find bar's text.

### Lines, case, formatting and encoding

![Line operations](docs/images/tools-lines.png)

| Tool | Notes |
| --- | --- |
| Sort A → Z / Z → A / by length, reverse | Natural order: `web-2` comes before `web-10` |
| Remove duplicate lines, remove empty lines | Keeps the first occurrence |
| Trim trailing / leading spaces | |
| Join lines | **Ctrl/Cmd+J** |
| Duplicate line | **Ctrl/Cmd+D** |
| Indentation → spaces / → tabs | Uses your tab size |
| UPPERCASE / lowercase / Title / Sentence / iNVERT case | **Ctrl/Cmd+Shift+U** / **Ctrl/Cmd+U**; works on the selection or the word at the cursor |
| Format document | **Shift+Alt+F**. JSON, XML, HTML and SQL (standard, PL/SQL, PostgreSQL, MySQL; keywords uppercased). Uses your indent settings |
| Minify | JSON and XML |
| Base64 encode / decode, URL encode / decode | UTF-8 safe |

Line tools apply to the selected lines, or the whole tab when nothing is selected. Formatting and encoding apply to the selection, or the whole tab. Invalid JSON reports the line and column of the problem.

### Go to line

**Ctrl/Cmd+G**, or click the *Ln, Col* position in the status bar. Enter a line number, or `line:column` such as `120:5`.

### Follow mode (tail -f)

![Follow mode](docs/images/follow.png)

For a tab linked to a log file, *Tools → Follow file changes* makes it read-only. Whenever the file changes on disk, the tab reloads and scrolls to the end, like Notepad++'s *Monitoring* or `tail -f`. The status bar shows **Following**; click it to stop.

### Line endings

The status bar shows whether the tab uses **LF** or **CRLF** line endings, and keeps a file's own endings when saving it. Windows files stay CRLF. Click the indicator to convert. New tabs use *Line endings for new tabs* from the settings.

### Word completion and minimap

![Word completion](docs/images/completion.png)

- **Word completion** suggests words already in the tab as you type, or press **Ctrl+Space**. Turn it off in the settings or the Tools menu.
- **Minimap** shows a zoomed-out overview on the right edge. It's off by default and works best in a wide pane.

## Split view

![Split view, stacked](docs/images/split-view.png)

Click **Split view** in the toolbar, or press `Ctrl/Cmd+\`, to show a second tab under the first. Each half has its own tab:

- **Switching halves**: click into a half to make it the active one. The toolbar, status bar and shortcuts act on the half you're working in, and its header is marked with an accent bar.
- **Tabs**: clicking a tab opens it in the active half. If that tab is already showing in the other half, the other half becomes active instead. A tab's right-click menu also has **Show in other pane**.
- **Resizing**: drag the divider between the halves.
- **Closing**: the **×** in a half's header closes that half; its tab stays open in the tab bar. Clicking **Split view** again also closes the split.
- **Side by side**: choose **More (…) → Split side by side**. This works well when the notepad is in a wide pane.

![Split view, side by side](docs/images/split-side-by-side.png)

The split, its size and its direction are remembered across restarts.

## Opening files from Obsidian

By default, clicking these in Obsidian's **file explorer**, or following a `[[link]]` to them, opens them in the notepad instead of elsewhere:

- **text and code files** anywhere in the vault (`.txt`, `.log`, `.sh`, `.json`, `.sql`…), which Obsidian would otherwise hand to your system's default app
- **notes in your notes folder**

Choose where they open under **Settings → Notepad Sidebar → Open files with**:

| Option | Opens files in |
| --- | --- |
| **Notepad Sidebar** *(default)* | A tab in the notepad |
| Obsidian (default behavior) | Nothing is redirected; Obsidian behaves as it normally would |
| System default app | Whatever your OS uses for that file type, e.g. Windows Notepad or Notepad++ (desktop only) |

Two toggles control which files are redirected: **Text and code files** and **Notes in the notes folder**. Notes outside the notes folder always open in Obsidian as usual.

**To open a file the normal Obsidian way**, `Ctrl/Cmd-click` it in the file explorer (or `Ctrl/Cmd-click` the link).

## Settings

![Settings](docs/images/settings.png)

| Setting | Default | Description |
| --- | --- | --- |
| Color scheme | Follow Obsidian theme | Syntax colours and editor background |
| Font family | Obsidian's monospace font | Any CSS font list, e.g. `JetBrains Mono, Consolas, monospace` |
| Font size / Line height | 14 px / 1.5 | |
| Line numbers, Word wrap, Highlight current line | On, Off, On | |
| Bracket matching, Auto-close brackets | On | |
| Fold gutter | On | Fold arrows for indented blocks |
| Show whitespace | Off | Shows spaces and tabs as faint marks |
| Tab size / Indent with tabs | 4 / Off | |
| Default language | Plain text | Syntax used for new tabs |
| Status bar | On | |
| Word completion | On | Suggest words from the tab as you type |
| Minimap | Off | |
| Line endings for new tabs | LF | Opened files keep their own |
| Open files with | Notepad Sidebar | See [Opening files from Obsidian](#opening-files-from-obsidian) |
| Text and code files / Notes in the notes folder | On / On | Which files are redirected |
| Notes folder | `Notepad` | Where tabs are saved. **Changing it renames the folder in your vault** and updates links; if a folder with the new name already exists, new saves go there instead |
| Save format | Markdown note | Default format offered in the save dialog |
| Auto-save linked files | Off | Keep writing changes to a tab's file automatically after its first save |
| Confirm before closing unsaved tabs | On | |
| New tab name | `new` | Prefix for new tabs: `new 1`, `new 2`… |

### Colour schemes

![Colour schemes](docs/images/color-schemes.png)

*Notepad++ classic, Monokai, Solarized dark, Solarized light and High contrast. "Follow Obsidian" uses your current theme's code colours.*

## Keyboard shortcuts

These apply while the notepad is focused. Everywhere else, Obsidian's own hotkeys are unchanged.

| Keys | Action |
| --- | --- |
| `Ctrl/Cmd+S` | Save (asks for a name the first time) |
| `Ctrl/Cmd+Shift+S` | Save as |
| `Ctrl/Cmd+N` | New tab |
| `Ctrl/Cmd+W` | Close tab |
| `Ctrl/Cmd+O` | Open a vault file in the notepad |
| `Ctrl/Cmd+E` | Toggle Source / Reading (Markdown tabs) |
| `Ctrl/Cmd+\` | Toggle split view |
| `Alt+1` … `Alt+5` | Highlight the word or selection in style 1–5 |
| `Alt+0` | Clear all highlights |
| `Ctrl/Cmd+F2` / `F2` / `Shift+F2` | Toggle bookmark / next / previous |
| `Ctrl/Cmd+G` | Go to line |
| `Ctrl/Cmd+Shift+F` | Find in all tabs |
| `Ctrl/Cmd+D` | Duplicate line |
| `Ctrl/Cmd+J` | Join lines |
| `Ctrl/Cmd+Shift+U` / `Ctrl/Cmd+U` | UPPERCASE / lowercase |
| `Shift+Alt+F` | Format document (JSON, XML, HTML, SQL) |
| `Ctrl+Space` | Word completion |
| `Ctrl/Cmd+F`, `Ctrl/Cmd+H` | Find and replace |
| `Enter` / `Shift+Enter` (in find) | Next / previous match |
| `Alt+Enter` (in find) | Select all matches |
| `Ctrl/Cmd+Alt+Enter` (in replace) | Replace all |
| `Ctrl+Tab`, `Ctrl+Shift+Tab` | Next / previous tab |
| `Esc` | Close the notes directory |
| `Tab`, `Shift+Tab` | Indent / outdent |
| `Ctrl/Cmd+/` | Toggle comment |
| `Alt+↑` / `Alt+↓` | Move line up / down |
| `Shift+Alt+↑` / `Shift+Alt+↓` | Copy line up / down |
| `Ctrl/Cmd+Shift+[` / `]` | Fold / unfold |
| `Alt`+drag | Rectangular selection |
| `Ctrl/Cmd`+click | Add a cursor |

### Commands

Search for "Notepad Sidebar" in the command palette. You can assign your own hotkeys to any of these in *Settings → Hotkeys*:

- Open
- New tab
- Open vault file in notepad
- Open current file in notepad
- Send selection to new notepad tab (also in the editor's right-click menu)
- Save current tab to notes folder / Save current tab as…
- Close current tab
- Toggle split view
- Next tab / Previous tab
- Copy mobile layout report (for bug reports). On a phone, copies the notepad's layout measurements so you can paste them into an issue.

## Where your data lives

| What | Where |
| --- | --- |
| Saved notes | Your notes folder, e.g. `Notepad/`. These are ordinary vault files |
| Unsaved tabs and settings | `.obsidian/plugins/notepad-sidebar/data.json` |

Unsaved tabs (and the split layout) are written to `data.json` about half a second after you stop typing. If you sync your vault (Obsidian Sync, iCloud, Git…), include the `.obsidian/plugins` folder if you want your unsaved tabs on other devices too.

## Building from source

Requirements: [Node.js](https://nodejs.org/) 18 or newer.

```bash
git clone https://github.com/Jake-Hare13/obsidian-sidebar-notepad.git
cd obsidian-sidebar-notepad
npm install
npm run build    # typecheck + production build → main.js
```

During development, `npm run dev` rebuilds on every change. For a fast loop, clone or symlink this repository into a test vault as `.obsidian/plugins/notepad-sidebar` and use the [Hot Reload](https://github.com/pjeby/hot-reload) plugin.

### Project layout

```text
src/
├── main.ts          Plugin entry: session model, persistence, commands, file I/O
├── view.ts          The sidebar view: tabs, split panes, editor, toolbar, status bar, reading view
├── search-panel.ts  The find and replace bar
├── edit-tools.ts    Line operations, case, JSON/XML formatting, encoders
├── style-tokens.ts  Highlight all occurrences (styles 1–5)
├── bookmarks.ts     Line bookmarks
├── compare.ts       Compare two tabs (diff decorations)
├── find-all.ts      Find in all tabs
├── daily-note.ts    Append to today's daily note
├── compat.ts        Checks for hidden or unsynced non-Markdown files
├── files-panel.ts   Notes directory panel
├── open-router.ts   "Open files with": file explorer and link handling
├── modals.ts        Save dialog, prompts, file and language pickers
├── languages.ts     Language definitions and highlighters
├── theme.ts         Syntax highlight style (driven by CSS variables)
├── settings.ts      Settings and settings tab
└── ui.ts            Small helpers (Obsidian-styled menus, icons)
styles.css           Layout and the colour schemes
manifest.json        Plugin metadata
```

The CodeMirror 6 core is provided by Obsidian at runtime (marked `external` in `esbuild.config.mjs`). Only the language modes are bundled.

## Publishing a release

Obsidian installs plugins from GitHub releases whose tag is exactly the version in `manifest.json` (e.g. `1.4.1`, with no `v`). The **Release** workflow handles this:

1. Bump the version: `npm version patch` (or `minor` / `major`). This updates `package.json`, `manifest.json` and `versions.json` together.
2. Merge the change into `main`.

When `manifest.json` changes on `main`, the workflow builds the plugin and publishes a release tagged with the version. The release has `main.js`, `manifest.json` and `styles.css` attached individually, plus `notepad-sidebar-<version>.zip` containing the same three files. Versions that are already released are skipped. You can also run it by hand: **Actions → Release → Run workflow**.

## License

[MIT](LICENSE)

## Troubleshooting

**The plugin doesn't appear under *Installed plugins*.**
Check that the three files sit directly inside `.obsidian/plugins/notepad-sidebar/`, not in a nested folder. Then click refresh, or restart Obsidian.

**"Failed to load plugin …" naming a different plugin.**
The message names the plugin that failed. This plugin's ID is `notepad-sidebar`. Other errors usually come from an older, unrelated plugin.

**`.txt` files still open in Windows Notepad.**
Check that *Open files with* is set to **Notepad Sidebar** and **Text and code files** is on. If the files don't show in the file explorer at all, turn on *Settings → Files and links → Detect all file extensions*.

**Menus look like plain system menus.**
The notepad always uses Obsidian-styled menus. If you still see system menus elsewhere in Obsidian, that's the *Settings → Appearance → Native menus* option.

**Where did my unsaved tab go?**
Unsaved tabs live in `data.json` (see [Where your data lives](#where-your-data-lives)). If the plugin folder was deleted and replaced during an update, restore `data.json` from a backup or from your sync's version history.
