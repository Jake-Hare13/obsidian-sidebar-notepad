import type { App } from "obsidian";
import { appInternals, vaultConfig } from "./internals";

/**
 * Checks for the two Obsidian settings that make non-Markdown files (.txt, .sh, …) invisible:
 *  - "Detect all file extensions" (Files and links): off → the file explorer hides them.
 *  - Obsidian Sync "Other file types" (Selective sync): off → they never reach other devices.
 * Both read internal settings defensively; null / "unknown" means "couldn't tell".
 */

export function detectAllExtensions(app: App): boolean | null {
	const v = vaultConfig(app.vault).getConfig?.("showUnsupportedFiles");
	return typeof v === "boolean" ? v : null;
}

/** Turn on "Detect all file extensions". Returns false if this Obsidian build doesn't allow it. */
export function enableDetectAllExtensions(app: App): boolean {
	const config = vaultConfig(app.vault);
	if (typeof config.setConfig !== "function") return false;
	config.setConfig("showUnsupportedFiles", true);
	return detectAllExtensions(app) === true;
}

export type SyncState = "not-used" | "other-on" | "other-off" | "unknown";

export function syncState(app: App): SyncState {
	const sync = appInternals(app).internalPlugins?.plugins?.sync;
	if (!sync?.enabled) return "not-used";
	const types = sync.instance?.allowTypes;
	const has = (v: string) => (types instanceof Set ? types.has(v) : Array.isArray(types) ? types.includes(v) : null);
	const other = has("unsupported");
	if (other === null) return "unknown";
	return other ? "other-on" : "other-off";
}

export function openSettingsTab(app: App, id: "file" | "sync") {
	const setting = appInternals(app).setting;
	setting?.open?.();
	setting?.openTabById?.(id);
}

/** Short explanations of what will go wrong for non-Markdown files on this setup (empty when all is well). */
export function nonMarkdownProblems(app: App): string[] {
	const problems: string[] = [];
	if (detectAllExtensions(app) === false) problems.push("hidden in Obsidian's file explorer");
	const sync = syncState(app);
	if (sync === "other-off") problems.push("not synced by Obsidian Sync");
	else if (sync === "unknown") problems.push("possibly not synced by Obsidian Sync (check Other file types)");
	return problems;
}
