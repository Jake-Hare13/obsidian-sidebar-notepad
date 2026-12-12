import type { App, Menu, MenuItem, Vault, Workspace } from "obsidian";

/**
 * Typed views of the few undocumented Obsidian internals this plugin touches.
 * Everything is optional: each caller checks before use and degrades gracefully if Obsidian changes.
 */

/** `app.vault.getConfig` / `setConfig` — read and change app settings such as "Detect all file extensions". */
export interface VaultConfig {
	getConfig?: (key: string) => unknown;
	setConfig?: (key: string, value: unknown) => void;
}

/** A core plugin entry, e.g. Obsidian Sync. */
export interface InternalPlugin {
	enabled?: boolean;
	instance?: {
		/** Sync's "Selective sync" file types ("image", "audio", "pdf", "video", "unsupported"). */
		allowTypes?: Set<string> | string[];
	};
}

export interface AppInternals {
	internalPlugins?: { plugins?: Record<string, InternalPlugin | undefined> };
	/** The settings modal. */
	setting?: { open?: () => void; openTabById?: (id: string) => void };
	/** Obsidian's fallback for file types it can't open itself. */
	openWithDefaultApp?: (path: string) => unknown;
}

export function appInternals(app: App): AppInternals {
	return app as unknown as AppInternals;
}

export function vaultConfig(vault: Vault): VaultConfig {
	return vault as unknown as VaultConfig;
}

/** Menus and menu items expose their element as `dom`. */
export function menuDom(m: Menu | MenuItem): HTMLElement | undefined {
	return (m as unknown as { dom?: HTMLElement }).dom;
}

export type OpenLinkText = Workspace["openLinkText"];
