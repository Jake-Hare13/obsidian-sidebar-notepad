import { App, TFile } from "obsidian";

/** Obsidian ships moment.js on window (the daily-notes library relies on it too). */
const now = (): any => (window as any).moment();
import { appHasDailyNotesPluginLoaded, createDailyNote, getAllDailyNotes, getDailyNote } from "obsidian-daily-notes-interface";

export interface DailyEntryOptions {
	text: string;
	/** Fence tag for code ("" or "markdown" for plain text / Markdown). */
	fence: string;
	title: string;
	/** Link to the tab's file, e.g. "[[deploy.sh]]", or null. */
	link: string | null;
	addHeader: boolean;
	timeFormat: string;
}

/** Build the block appended to the daily note. */
export function buildDailyEntry(o: DailyEntryOptions): string {
	const body = o.text.replace(/\s+$/, "");
	let block = body;
	if (o.fence && o.fence !== "markdown") {
		const fence = body.includes("```") ? "~~~~" : "```";
		block = `${fence}${o.fence}\n${body}\n${fence}`;
	}
	if (!o.addHeader) return block + "\n";
	const head = `**${now().format(o.timeFormat || "HH:mm")}** · ${o.link ?? o.title}`;
	return `${head}\n${block}\n`;
}

/**
 * Insert `entry` at the end of the section under `heading` (e.g. "## Notes"); if the heading isn't there,
 * add it at the end of the note. With no heading, append to the end of the note.
 */
export function insertEntry(doc: string, entry: string, heading: string): string {
	const sep = (s: string) => (s.length === 0 ? "" : s.endsWith("\n\n") ? "" : s.endsWith("\n") ? "\n" : "\n\n");
	const h = heading.trim();
	if (!h) return doc + sep(doc) + entry;

	const m = /^(#{1,6})\s+(.*)$/.exec(h);
	const level = m ? m[1].length : 2;
	const title = (m ? m[2] : h).trim().toLowerCase();
	const lines = doc.split("\n");
	let start = -1;
	let inFence = false;
	for (let i = 0; i < lines.length; i++) {
		if (/^\s*(```|~~~)/.test(lines[i])) inFence = !inFence;
		if (inFence) continue;
		const hm = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(lines[i]);
		if (hm && hm[1].length === level && hm[2].trim().toLowerCase() === title) {
			start = i;
			break;
		}
	}
	if (start < 0) {
		const headingLine = m ? h : `## ${h}`;
		return doc + sep(doc) + headingLine + "\n\n" + entry;
	}
	// End of the section: next heading of the same or higher level (outside code blocks).
	let end = lines.length;
	inFence = false;
	for (let i = start + 1; i < lines.length; i++) {
		if (/^\s*(```|~~~)/.test(lines[i])) inFence = !inFence;
		if (inFence) continue;
		const hm = /^(#{1,6})\s/.exec(lines[i]);
		if (hm && hm[1].length <= level) {
			end = i;
			break;
		}
	}
	const before = lines.slice(0, end).join("\n").replace(/\n+$/, "");
	const after = lines.slice(end).join("\n");
	return before + "\n\n" + entry + (after ? "\n" + after : "");
}

export function dailyNotesAvailable(): boolean {
	try {
		return appHasDailyNotesPluginLoaded();
	} catch {
		return false;
	}
}

/** Get today's daily note, creating it from the user's template if needed. */
export async function getOrCreateTodayNote(): Promise<TFile> {
	const today = now();
	const existing = getDailyNote(today, getAllDailyNotes());
	if (existing) return existing;
	const created = await createDailyNote(today);
	if (!created) throw new Error("Couldn't create today's daily note");
	return created;
}

export async function appendToToday(app: App, entry: string, heading: string): Promise<TFile> {
	const note = await getOrCreateTodayNote();
	const vault = app.vault as any;
	if (typeof vault.process === "function") await vault.process(note, (doc: string) => insertEntry(doc, entry, heading));
	else await app.vault.modify(note, insertEntry(await app.vault.read(note), entry, heading));
	return note;
}
