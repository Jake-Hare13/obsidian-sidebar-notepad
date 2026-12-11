import { StreamLanguage, StreamParser } from "@codemirror/language";
import { Extension } from "@codemirror/state";
import { Tag, tags } from "@lezer/highlight";

import { javascript, json, typescript } from "@codemirror/legacy-modes/mode/javascript";
import { c, cpp, csharp, java, kotlin, scala } from "@codemirror/legacy-modes/mode/clike";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { powerShell } from "@codemirror/legacy-modes/mode/powershell";
import { yaml } from "@codemirror/legacy-modes/mode/yaml";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { standardSQL, pgSQL, mySQL, plSQL } from "@codemirror/legacy-modes/mode/sql";
import { xml, html } from "@codemirror/legacy-modes/mode/xml";
import { css, sCSS } from "@codemirror/legacy-modes/mode/css";
import { go } from "@codemirror/legacy-modes/mode/go";
import { rust } from "@codemirror/legacy-modes/mode/rust";
import { dockerFile } from "@codemirror/legacy-modes/mode/dockerfile";
import { nginx } from "@codemirror/legacy-modes/mode/nginx";
import { diff } from "@codemirror/legacy-modes/mode/diff";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { perl } from "@codemirror/legacy-modes/mode/perl";
import { groovy } from "@codemirror/legacy-modes/mode/groovy";
import { python } from "@codemirror/legacy-modes/mode/python";

/** Custom highlight tags for log files. Styled in theme.ts. */
export const logTags = {
	error: Tag.define(),
	warn: Tag.define(),
	info: Tag.define(),
	debug: Tag.define(),
	timestamp: Tag.define(),
};

/** A lightweight Markdown highlighter (headings, emphasis, code, links, lists, quotes). */
const markdownLite: StreamParser<{ inFence: boolean }> = {
	name: "markdown",
	startState: () => ({ inFence: false }),
	copyState: (s) => ({ inFence: s.inFence }),
	token(stream, state) {
		if (stream.sol()) {
			if (stream.match(/^\s*(```|~~~)/)) {
				state.inFence = !state.inFence;
				stream.skipToEnd();
				return "meta";
			}
			if (state.inFence) {
				stream.skipToEnd();
				return "monospace";
			}
			if (stream.match(/^#{1,6}\s.*$/)) return "heading";
			if (stream.match(/^\s*>.*$/)) return "quote";
			if (stream.match(/^\s*(---|\*\*\*|___)\s*$/)) return "contentSeparator";
			if (stream.match(/^\s*([-*+]|\d+[.)])\s(\[[ xX]\]\s)?/)) return "list";
		}
		if (state.inFence) {
			stream.skipToEnd();
			return "monospace";
		}
		if (stream.match(/^`[^`]+`/)) return "monospace";
		if (stream.match(/^\*\*[^*]+\*\*/) || stream.match(/^__[^_]+__/)) return "strong";
		if (stream.match(/^\*[^*\s][^*]*\*/) || stream.match(/^_[^_\s][^_]*_/)) return "emphasis";
		if (stream.match(/^~~[^~]+~~/)) return "strikethrough";
		if (stream.match(/^!?\[\[[^\]]+\]\]/)) return "link";
		if (stream.match(/^!?\[[^\]]*\]\([^)]*\)/)) return "link";
		if (stream.match(/^https?:\/\/[^\s)]+/)) return "url";
		if (stream.match(/^#[A-Za-z][\w/-]*/)) return "labelName";
		if (!stream.eatWhile(/[^`*_~![#h]/)) stream.next();
		return null;
	},
};

/** Log-file highlighter: timestamps, levels, quoted strings, numbers, URLs. */
const logMode: StreamParser<unknown> = {
	name: "log",
	tokenTable: {
		logError: logTags.error,
		logWarn: logTags.warn,
		logInfo: logTags.info,
		logDebug: logTags.debug,
		logTime: logTags.timestamp,
	},
	token(stream) {
		if (stream.eatSpace()) return null;
		if (stream.match(/^\d{4}[-/]\d{2}[-/]\d{2}([T ]\d{2}:\d{2}(:\d{2}([.,]\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?/)) return "logTime";
		if (stream.match(/^\d{2}:\d{2}:\d{2}([.,]\d+)?/)) return "logTime";
		if (stream.match(/^(ERROR|ERR|FATAL|SEVERE|CRITICAL|CRIT|EMERG|ALERT|PANIC|EXCEPTION|FAILED|FAILURE|FAIL)\b/i)) return "logError";
		if (stream.match(/^(WARNING|WARN)\b/i)) return "logWarn";
		if (stream.match(/^(INFO|NOTICE|OK|SUCCESS)\b/i)) return "logInfo";
		if (stream.match(/^(DEBUG|TRACE|VERBOSE|FINE|FINER|FINEST)\b/i)) return "logDebug";
		if (stream.match(/^https?:\/\/\S+/)) return "link";
		if (stream.match(/^"(?:[^"\\]|\\.)*"?/) || stream.match(/^'(?:[^'\\]|\\.)*'?/)) return "string";
		if (stream.match(/^\d+(\.\d+)*\b/)) return "number";
		if (stream.match(/^[\w$.-]+/)) return null;
		stream.next();
		return null;
	},
};

const plainText: StreamParser<unknown> = {
	name: "plaintext",
	token(stream) {
		stream.skipToEnd();
		return null;
	},
};

/** Give a legacy parser extra token names (avoids "unknown tag" warnings). */
function withTokens<T>(p: StreamParser<T>, table: Record<string, Tag>): StreamParser<T> {
	return { ...p, tokenTable: { ...(p.tokenTable ?? {}), ...table } };
}
const jsTokens = { property: tags.propertyName };

export interface LangDef {
	id: string;
	name: string;
	/** File extensions, first one is used when saving in native format. */
	ext: string[];
	/** Language tag used for fenced code blocks in Markdown. */
	fence: string;
	parser: StreamParser<any>;
}

export const LANGUAGES: LangDef[] = [
	{ id: "plaintext", name: "Plain text", ext: ["txt"], fence: "", parser: plainText },
	{ id: "markdown", name: "Markdown", ext: ["md", "markdown"], fence: "markdown", parser: markdownLite },
	{ id: "log", name: "Log", ext: ["log", "out"], fence: "log", parser: logMode },
	{ id: "bash", name: "Shell / Bash", ext: ["sh", "bash", "zsh", "ksh", "env"], fence: "bash", parser: shell },
	{ id: "powershell", name: "PowerShell", ext: ["ps1", "psm1", "psd1"], fence: "powershell", parser: powerShell },
	{ id: "python", name: "Python", ext: ["py", "pyw"], fence: "python", parser: python },
	{ id: "javascript", name: "JavaScript", ext: ["js", "mjs", "cjs", "jsx"], fence: "javascript", parser: withTokens(javascript, jsTokens) },
	{ id: "typescript", name: "TypeScript", ext: ["ts", "tsx", "mts", "cts"], fence: "typescript", parser: withTokens(typescript, jsTokens) },
	{ id: "json", name: "JSON", ext: ["json", "jsonc"], fence: "json", parser: withTokens(json, jsTokens) },
	{ id: "yaml", name: "YAML", ext: ["yaml", "yml"], fence: "yaml", parser: yaml },
	{ id: "toml", name: "TOML", ext: ["toml"], fence: "toml", parser: toml },
	{ id: "ini", name: "INI / Properties", ext: ["ini", "properties", "conf", "cfg"], fence: "ini", parser: properties },
	{ id: "xml", name: "XML", ext: ["xml", "xsd", "xsl", "svg", "pom"], fence: "xml", parser: xml },
	{ id: "html", name: "HTML", ext: ["html", "htm"], fence: "html", parser: html },
	{ id: "css", name: "CSS", ext: ["css"], fence: "css", parser: css },
	{ id: "scss", name: "SCSS", ext: ["scss"], fence: "scss", parser: sCSS },
	{ id: "sql", name: "SQL", ext: ["sql"], fence: "sql", parser: standardSQL },
	{ id: "plsql", name: "PL/SQL (Oracle)", ext: ["pls", "pks", "pkb"], fence: "plsql", parser: plSQL },
	{ id: "pgsql", name: "PostgreSQL", ext: ["pgsql"], fence: "sql", parser: pgSQL },
	{ id: "mysql", name: "MySQL", ext: ["mysql"], fence: "sql", parser: mySQL },
	{ id: "go", name: "Go", ext: ["go"], fence: "go", parser: go },
	{ id: "rust", name: "Rust", ext: ["rs"], fence: "rust", parser: rust },
	{ id: "c", name: "C", ext: ["c", "h"], fence: "c", parser: c },
	{ id: "cpp", name: "C++", ext: ["cpp", "cc", "cxx", "hpp", "hh"], fence: "cpp", parser: cpp },
	{ id: "csharp", name: "C#", ext: ["cs"], fence: "csharp", parser: csharp },
	{ id: "java", name: "Java", ext: ["java"], fence: "java", parser: java },
	{ id: "kotlin", name: "Kotlin", ext: ["kt", "kts"], fence: "kotlin", parser: kotlin },
	{ id: "scala", name: "Scala", ext: ["scala", "sc"], fence: "scala", parser: scala },
	{ id: "groovy", name: "Groovy / Jenkinsfile", ext: ["groovy", "gradle", "jenkinsfile"], fence: "groovy", parser: groovy },
	{ id: "ruby", name: "Ruby", ext: ["rb"], fence: "ruby", parser: ruby },
	{ id: "perl", name: "Perl", ext: ["pl", "pm"], fence: "perl", parser: perl },
	{ id: "lua", name: "Lua", ext: ["lua"], fence: "lua", parser: lua },
	{ id: "dockerfile", name: "Dockerfile", ext: ["dockerfile"], fence: "dockerfile", parser: dockerFile },
	{ id: "nginx", name: "Nginx config", ext: ["nginx"], fence: "nginx", parser: nginx },
	{ id: "diff", name: "Diff / Patch", ext: ["diff", "patch"], fence: "diff", parser: diff },
];

const byId = new Map(LANGUAGES.map((l) => [l.id, l]));
const cache = new Map<string, Extension>();

export function getLanguage(id: string): LangDef {
	return byId.get(id) ?? LANGUAGES[0];
}

export function languageExtension(id: string): Extension {
	const def = getLanguage(id);
	let ext = cache.get(def.id);
	if (!ext) {
		ext = StreamLanguage.define(def.parser as any);
		cache.set(def.id, ext);
	}
	return ext;
}

/** Guess a language from a file extension or fence tag. */
export function languageFromExtension(extOrFence: string): string {
	const e = extOrFence.toLowerCase().trim();
	if (!e) return "plaintext";
	for (const l of LANGUAGES) if (l.ext.includes(e)) return l.id;
	const aliases: Record<string, string> = {
		sh: "bash", shell: "bash", zsh: "bash", js: "javascript", ts: "typescript", py: "python",
		yml: "yaml", ps: "powershell", ps1: "powershell", "c#": "csharp", cs: "csharp", "c++": "cpp",
		text: "plaintext", txt: "plaintext", md: "markdown", docker: "dockerfile", patch: "diff",
		properties: "ini", conf: "ini", jenkins: "groovy",
	};
	if (aliases[e]) return aliases[e];
	for (const l of LANGUAGES) if (l.fence === e || l.id === e) return l.id;
	return "plaintext";
}

/** File extensions the "Open file" picker will offer. */
export const OPENABLE_EXTENSIONS = new Set<string>([
	...LANGUAGES.flatMap((l) => l.ext),
	"csv", "tsv", "text", "rst", "adoc", "tf", "hcl", "gitignore", "editorconfig",
]);
