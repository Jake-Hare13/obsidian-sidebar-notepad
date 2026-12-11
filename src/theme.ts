import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { logTags } from "./languages";

/**
 * All colours come from CSS variables (--np-*) defined in styles.css per colour
 * scheme, so switching schemes is just a class change on the view container.
 */
const highlight = HighlightStyle.define([
	{ tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword, t.self], color: "var(--np-keyword)", fontWeight: "var(--np-keyword-weight)" },
	{ tag: [t.string, t.special(t.string), t.character, t.inserted], color: "var(--np-string)" },
	{ tag: [t.regexp, t.escape], color: "var(--np-regexp)" },
	{ tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "var(--np-comment)", fontStyle: "var(--np-comment-style)" },
	{ tag: [t.number, t.integer, t.float, t.bool, t.null, t.atom, t.unit], color: "var(--np-number)" },
	{ tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: "var(--np-function)" },
	{ tag: [t.typeName, t.className, t.namespace, t.standard(t.variableName), t.standard(t.typeName)], color: "var(--np-type)" },
	{ tag: [t.propertyName, t.attributeName], color: "var(--np-property)" },
	{ tag: [t.variableName, t.definition(t.variableName), t.special(t.variableName)], color: "var(--np-variable)" },
	{ tag: [t.operator, t.derefOperator, t.compareOperator, t.arithmeticOperator, t.logicOperator], color: "var(--np-operator)" },
	{ tag: [t.punctuation, t.bracket, t.separator, t.paren, t.brace, t.squareBracket], color: "var(--np-punctuation)" },
	{ tag: [t.tagName, t.angleBracket], color: "var(--np-tag)" },
	{ tag: [t.attributeValue], color: "var(--np-string)" },
	{ tag: [t.meta, t.processingInstruction, t.documentMeta, t.annotation], color: "var(--np-meta)" },
	{ tag: [t.heading, t.heading1, t.heading2, t.heading3], color: "var(--np-heading)", fontWeight: "bold" },
	{ tag: t.strong, fontWeight: "bold" },
	{ tag: t.emphasis, fontStyle: "italic" },
	{ tag: t.strikethrough, textDecoration: "line-through" },
	{ tag: [t.link, t.url], color: "var(--np-link)", textDecoration: "underline" },
	{ tag: t.labelName, color: "var(--np-tag)" },
	{ tag: t.quote, color: "var(--np-comment)", fontStyle: "italic" },
	{ tag: t.monospace, color: "var(--np-string)" },
	{ tag: t.list, color: "var(--np-keyword)" },
	{ tag: t.contentSeparator, color: "var(--np-meta)" },
	{ tag: [t.invalid, t.deleted], color: "var(--np-error)" },
	{ tag: logTags.error, color: "var(--np-error)", fontWeight: "bold" },
	{ tag: logTags.warn, color: "var(--np-warn)", fontWeight: "bold" },
	{ tag: logTags.info, color: "var(--np-info)" },
	{ tag: logTags.debug, color: "var(--np-comment)" },
	{ tag: logTags.timestamp, color: "var(--np-meta)" },
]);

export const notepadHighlighting = syntaxHighlighting(highlight);

/** Base editor chrome. Most visuals are in styles.css; this keeps layout sane. */
export const notepadBaseTheme = EditorView.theme({
	"&": { height: "100%" },
	".cm-scroller": { overflow: "auto" },
	".cm-content": { padding: "6px 0" },
	".cm-line": { padding: "0 8px 0 6px" },
});
