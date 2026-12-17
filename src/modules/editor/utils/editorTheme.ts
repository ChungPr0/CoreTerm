import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { EDITOR_PALETTES, type ResolvedTheme } from "@/shared/theme";

function createSyntaxHighlighting(theme: ResolvedTheme): Extension {
  const s = EDITOR_PALETTES[theme].syntax;
  return syntaxHighlighting(
    HighlightStyle.define([
      { tag: [t.keyword, t.modifier, t.operatorKeyword], color: s.keyword },
      { tag: [t.name, t.deleted, t.character, t.macroName], color: s.name },
      { tag: [t.function(t.variableName), t.function(t.propertyName)], color: s.func },
      { tag: [t.propertyName, t.attributeName], color: s.property },
      { tag: [t.color, t.constant(t.name), t.standard(t.name)], color: s.constant },
      { tag: [t.definition(t.name), t.separator], color: s.name },
      {
        tag: [t.typeName, t.className, t.changed, t.annotation, t.self, t.namespace],
        color: s.type,
      },
      { tag: [t.number, t.bool, t.null, t.atom], color: s.number },
      {
        tag: [t.operator, t.url, t.escape, t.regexp, t.link, t.special(t.string)],
        color: s.operator,
      },
      { tag: [t.meta, t.comment], color: s.comment, fontStyle: "italic" },
      { tag: t.strong, fontWeight: "bold", color: s.heading },
      { tag: t.emphasis, fontStyle: "italic", color: s.name },
      { tag: t.heading, fontWeight: "bold", color: s.heading },
      { tag: [t.string, t.inserted], color: s.string },
      { tag: t.tagName, color: s.keyword },
      { tag: t.invalid, color: s.invalid, textDecoration: "underline" },
    ])
  );
}

const SYNTAX_BY_THEME: Record<ResolvedTheme, Extension> = {
  dark: createSyntaxHighlighting("dark"),
  light: createSyntaxHighlighting("light"),
};

export const coreTermSyntaxHighlighting: Extension = SYNTAX_BY_THEME.dark;

export function createCoreTermEditorTheme(
  fontSizePx: number,
  theme: ResolvedTheme = "dark"
): Extension {
  const p = EDITOR_PALETTES[theme];
  const viewTheme = EditorView.theme(
    {
      "&": {
        height: "100%",
        color: p.foreground,
        backgroundColor: p.background,
        fontSize: `${fontSizePx}px`,
        fontFamily:
          "'JetBrains Mono', 'Cascadia Code', 'Fira Code', Consolas, 'Courier New', monospace",
      },
      ".cm-scroller": {
        overflow: "auto",
        scrollbarGutter: "stable",
        lineHeight: "1.55",
        fontFamily: "inherit",
        cursor: "var(--ct-cursor-text)",
      },
      ".cm-content": {
        caretColor: p.caret,
        padding: "8px 0 24px 0",
        cursor: "var(--ct-cursor-text)",
      },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: p.caret,
        borderLeftWidth: "1.5px",
      },
      "&.cm-focused": {
        outline: "none",
      },
      "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
        {
          backgroundColor: `${p.selectionBg} !important`,
        },
      ".cm-activeLine": {
        backgroundColor: p.activeLineBg,
      },
      ".cm-gutters": {
        backgroundColor: p.background,
        color: p.gutterFg,
        borderRight: `1px solid ${p.gutterBorder}`,
        paddingRight: "4px",
        userSelect: "none",
        cursor: "default",
      },
      ".cm-lineNumbers .cm-gutterElement": {
        minWidth: "40px",
        padding: "0 8px 0 12px",
      },
      ".cm-activeLineGutter": {
        backgroundColor: p.activeLineBg,
        color: p.gutterActiveFg,
      },
      ".cm-foldGutter .cm-gutterElement": {
        padding: "0 4px",
        color: p.gutterFg,
      },
      ".cm-foldPlaceholder": {
        backgroundColor: p.foldBg,
        border: `1px solid ${p.foldBorder}`,
        color: p.foldFg,
        borderRadius: "3px",
        padding: "0 4px",
        cursor: "pointer",
      },
      ".cm-searchMatch": {
        backgroundColor: p.searchMatchBg,
        outline: `1px solid ${p.searchMatchBorder}`,
        borderRadius: "2px",
      },
      ".cm-searchMatch.cm-searchMatch-selected": {
        backgroundColor: `${p.searchActiveBg} !important`,
        outline: `1.5px solid ${p.searchActiveBorder} !important`,
        borderRadius: "2px",
      },
      ".cm-selectionMatch": {
        backgroundColor: p.selectionMatchBg,
        outline: `1px solid ${p.selectionMatchBorder}`,
        borderRadius: "2px",
      },
      ".cm-matchingBracket": {
        backgroundColor: p.bracketMatchBg,
        outline: `1px solid ${p.bracketMatchBorder}`,
      },
    },
    { dark: p.isDark }
  );

  return [viewTheme, SYNTAX_BY_THEME[theme]];
}
