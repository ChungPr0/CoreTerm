import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(HERE, "../../..");

const RAW_BUTTON_RE = /<button\b/;
const RAW_INPUT_RE = /<input\b/;
const RAW_SELECT_TEXTAREA_RE = /<(?:select|textarea)\b/;
const RAW_KBD_RE = /<kbd\b/;
const ARBITRARY_Z_INDEX_RE = /\bz-\[\d+\]/;
const RAW_HTML_TAG_START_RE =
  /<(div|span|p|label|a|li|ul|header|footer|section|h[1-6]|svg|img|td|th|tr)(?=[\s/>])/;
const RAW_TITLE_ATTR_RE = /\btitle\s*=/;
const BASE_BUTTON_USAGE_RE = /\bBaseButton\b/;
const DEPRECATED_EDIT_ICON_RE = /\bEdit[23]\b/;
const HARDCODED_COLOR_LITERAL_RE =
  /(?<!&)#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\s*\(/;
const RAW_TAILWIND_COLOR_CLASS_RE =
  /(?<![\w-])(?:[\w-]+:)*(?:bg|text|border|ring|divide|from|via|to|shadow|stroke|fill|accent|caret|outline|placeholder|decoration)-(?:slate|gray|zinc|neutral|stone|sky|blue|indigo|violet|purple|fuchsia|pink|rose|red|emerald|green|lime|amber|yellow|orange|cyan|teal|white|black)(?:-\d+|\/\d+|(?![\w-]))/;
const FORBIDDEN_SHARED_IMPORT_RE =
  /\bfrom\s+["'](?:@\/(?:modules|app)\/|\.\.\/(?:\.\.\/)+(?:modules|app)\/)/;

const SEMANTIC_ACTION_ICON_RULES: ReadonlyArray<{
  pattern: RegExp;
  replacement: string;
}> = [
  { pattern: /<Copy\b/, replacement: "CopyButton" },
  { pattern: /<Plus\b/, replacement: "AddButton" },
  { pattern: /<Pencil\b/, replacement: "EditButton" },
  { pattern: /<Trash2?\b/, replacement: "DeleteButton" },
  { pattern: /<Save\b/, replacement: "SaveButton" },
  { pattern: /<X\b/, replacement: "CloseButton" },
  { pattern: /<RefreshCw\b/, replacement: "RefreshButton" },
  { pattern: /<RotateCw\b/, replacement: "ReconnectButton" },
  { pattern: /<RotateCcw\b/, replacement: "ResetButton" },
  {
    pattern: /<Eye\b[\s\S]*?<EyeOff\b|<EyeOff\b[\s\S]*?<Eye\b/,
    replacement: "RevealButton",
  },
];

/** Extracts every `<Button ...>`, `<IconButton ...>`, or `<ActionModal ...>` opening tag using brace/string-aware scanning. */
function extractOpeningTags(
  source: string,
  tagPattern: RegExp
): Array<{ tagName: string; text: string; line: number }> {
  const results: Array<{ tagName: string; text: string; line: number }> = [];
  const startRe = new RegExp(tagPattern.source, "g");
  let match: RegExpExecArray | null;

  while ((match = startRe.exec(source)) !== null) {
    const startIdx = match.index;
    const tagName = match[1];
    let i = startIdx + match[0].length;
    let braceDepth = 0;
    let quote: '"' | "'" | "`" | null = null;
    let endIdx = -1;

    while (i < source.length) {
      const ch = source[i];
      if (quote) {
        if (ch === "\\") {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        i += 1;
        continue;
      }
      if (ch === "{") {
        braceDepth += 1;
      } else if (ch === "}") {
        if (braceDepth > 0) braceDepth -= 1;
      } else if (ch === ">" && braceDepth === 0) {
        endIdx = i + 1;
        break;
      }
      i += 1;
    }

    if (endIdx !== -1) {
      const line = source.slice(0, startIdx).split(/\r?\n/).length;
      results.push({ tagName, text: source.slice(startIdx, endIdx), line });
      startRe.lastIndex = endIdx;
    }
  }
  return results;
}

const ACTION_MODAL_RAW_CONFIRM_ICON_RE =
  /confirmIcon=\{[\s\S]*?<(Save|Plus|Pencil|Trash2?|RotateCcw|X)\b/;

function scanSemanticActionButtonViolations(files: string[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    for (const tag of extractOpeningTags(source, /<(IconButton|Button)(?=[\s/>])/)) {
      for (const rule of SEMANTIC_ACTION_ICON_RULES) {
        if (rule.pattern.test(tag.text)) {
          violations.push(
            `${relPath(file)}:${tag.line} -> <${tag.tagName}> uses raw action icon; use ${rule.replacement} from @/shared/ui`
          );
        }
      }
    }
    for (const tag of extractOpeningTags(source, /<(ActionModal)(?=[\s/>])/)) {
      if (ACTION_MODAL_RAW_CONFIRM_ICON_RE.test(tag.text)) {
        violations.push(
          `${relPath(file)}:${tag.line} -> <ActionModal> uses raw semantic confirmIcon; use confirmAction="save" | "add" | "delete" | "reset" | "close"`
        );
      }
    }
  }
  return violations;
}

function scanRawHtmlTitleViolations(files: string[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    for (const tag of extractOpeningTags(source, RAW_HTML_TAG_START_RE)) {
      if (RAW_TITLE_ATTR_RE.test(tag.text)) {
        violations.push(
          `${relPath(file)}:${tag.line} -> <${tag.tagName}> uses native HTML title=; use data-tooltip or <Tooltip /> from @/shared/ui`
        );
      }
    }
  }
  return violations;
}

function collectFiles(
  dir: string,
  extensions: ReadonlySet<string>,
  out: string[] = []
): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, extensions, out);
    } else if (extensions.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

function relPath(absPath: string): string {
  return path.relative(SRC_ROOT, absPath).replace(/\\/g, "/");
}

function scanViolations(files: string[], pattern: RegExp): string[] {
  const violations: string[] = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const match = pattern.exec(line);
      if (match) {
        violations.push(`${relPath(file)}:${i + 1} -> "${match[0]}" in: ${line.trim()}`);
      }
    }
  }
  return violations;
}

describe("Design System & Architecture Static Guard", () => {
  it("validates guard regexes against positive and negative fixtures", () => {
    expect(RAW_BUTTON_RE.test('<button type="button">Ok</button>')).toBe(true);
    expect(RAW_BUTTON_RE.test("<Button variant='primary'>Ok</Button>")).toBe(false);

    expect(HARDCODED_COLOR_LITERAL_RE.test("bg-[#090d16]")).toBe(true);
    expect(HARDCODED_COLOR_LITERAL_RE.test("rgba(56, 189, 248, 0.38)")).toBe(true);
    expect(HARDCODED_COLOR_LITERAL_RE.test("hsl(210, 40%, 98%)")).toBe(true);
    expect(HARDCODED_COLOR_LITERAL_RE.test("#root { width: 100%; }")).toBe(false);
    expect(HARDCODED_COLOR_LITERAL_RE.test("&#x27;")).toBe(false);

    expect(RAW_TAILWIND_COLOR_CLASS_RE.test("bg-slate-900")).toBe(true);
    expect(RAW_TAILWIND_COLOR_CLASS_RE.test("hover:text-sky-400/80")).toBe(true);
    expect(RAW_TAILWIND_COLOR_CLASS_RE.test("focus-visible:ring-emerald-500")).toBe(true);
    expect(RAW_TAILWIND_COLOR_CLASS_RE.test("bg-white")).toBe(true);
    expect(RAW_TAILWIND_COLOR_CLASS_RE.test("bg-ct-surface text-ct-fg")).toBe(false);
    expect(RAW_TAILWIND_COLOR_CLASS_RE.test("focus-visible:ring-ct-ring-neutral")).toBe(false);

    expect(BASE_BUTTON_USAGE_RE.test('import { BaseButton } from "@/shared/ui";')).toBe(true);
    expect(BASE_BUTTON_USAGE_RE.test("<Button>Save</Button>")).toBe(false);

    expect(DEPRECATED_EDIT_ICON_RE.test('import { Edit2 } from "lucide-react";')).toBe(true);
    expect(DEPRECATED_EDIT_ICON_RE.test("<Edit3 className='w-3 h-3' />")).toBe(true);
    expect(DEPRECATED_EDIT_ICON_RE.test("<EditButton iconOnly />")).toBe(false);

    const btnRe = /<(IconButton|Button)(?=[\s/>])/;
    const arrowFnTag =
      '<IconButton onClick={(e) => { e.stopPropagation(); }} icon={<Trash2 className="w-3 h-3" />} />';
    const parsedBad = extractOpeningTags(arrowFnTag, btnRe);
    expect(parsedBad).toHaveLength(1);
    expect(SEMANTIC_ACTION_ICON_RULES.some((r) => r.pattern.test(parsedBad[0].text))).toBe(true);

    const eyeToggleTag =
      '<IconButton onClick={() => toggle()} icon={shown ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />} />';
    const parsedEye = extractOpeningTags(eyeToggleTag, btnRe);
    expect(parsedEye).toHaveLength(1);
    expect(SEMANTIC_ACTION_ICON_RULES.some((r) => r.pattern.test(parsedEye[0].text))).toBe(true);

    const safeTag =
      '<Button onClick={() => open()} leftIcon={<FolderOpen className="w-3.5 h-3.5" />}>Open</Button>';
    const parsedSafe = extractOpeningTags(safeTag, btnRe);
    expect(parsedSafe).toHaveLength(1);
    expect(SEMANTIC_ACTION_ICON_RULES.some((r) => r.pattern.test(parsedSafe[0].text))).toBe(false);

    const singleEyeOffTag =
      '<Button leftIcon={<EyeOff className="w-3.5 h-3.5" />}>Allow Redacted</Button>';
    const parsedSingleEye = extractOpeningTags(singleEyeOffTag, btnRe);
    expect(parsedSingleEye).toHaveLength(1);
    expect(SEMANTIC_ACTION_ICON_RULES.some((r) => r.pattern.test(parsedSingleEye[0].text))).toBe(
      false
    );

    const reconnectTag =
      '<Button variant="primary" leftIcon={<RotateCw className="w-3.5 h-3.5" />}>Reconnect</Button>';
    const parsedReconnect = extractOpeningTags(reconnectTag, btnRe);
    expect(parsedReconnect).toHaveLength(1);
    expect(SEMANTIC_ACTION_ICON_RULES.some((r) => r.pattern.test(parsedReconnect[0].text))).toBe(
      true
    );

    const badModalTag =
      '<ActionModal isOpen title="Edit" icon={<Keyboard />} confirmIcon={<Save className="h-3.5 w-3.5" />} />';
    expect(ACTION_MODAL_RAW_CONFIRM_ICON_RE.test(badModalTag)).toBe(true);
    expect(
      ACTION_MODAL_RAW_CONFIRM_ICON_RE.test(
        '<ActionModal isOpen title="Close" confirmIcon={<X className="h-3.5 w-3.5" />} />'
      )
    ).toBe(true);
    expect(
      ACTION_MODAL_RAW_CONFIRM_ICON_RE.test(
        '<ActionModal isOpen title="Rename" confirmIcon={<Pencil className="h-3.5 w-3.5" />} />'
      )
    ).toBe(true);

    expect(RAW_SELECT_TEXTAREA_RE.test("<select value={v}>")).toBe(true);
    expect(RAW_SELECT_TEXTAREA_RE.test("<textarea rows={3} />")).toBe(true);
    expect(RAW_SELECT_TEXTAREA_RE.test("<Select value={v} />")).toBe(false);

    expect(RAW_KBD_RE.test("<kbd>Ctrl</kbd>")).toBe(true);
    expect(RAW_KBD_RE.test("<Kbd>Ctrl</Kbd>")).toBe(false);

    expect(ARBITRARY_Z_INDEX_RE.test('className="fixed z-[90]"')).toBe(true);
    expect(ARBITRARY_Z_INDEX_RE.test("UI_Z_INDEX.popover")).toBe(false);

    const rawDivTitle = '<div\n className="truncate"\n title={url}\n>';
    const rawTags = extractOpeningTags(rawDivTitle, RAW_HTML_TAG_START_RE);
    expect(rawTags).toHaveLength(1);
    expect(RAW_TITLE_ATTR_RE.test(rawTags[0].text)).toBe(true);
  });

  it("forbids BaseButton usage outside src/shared/ui", () => {
    const files = [
      ...collectFiles(path.join(SRC_ROOT, "app"), new Set([".ts", ".tsx"])),
      ...collectFiles(path.join(SRC_ROOT, "modules"), new Set([".ts", ".tsx"])),
    ];
    expect(files.length).toBeGreaterThan(50);
    expect(scanViolations(files, BASE_BUTTON_USAGE_RE)).toEqual([]);
  });

  it("forbids deprecated Edit2/Edit3 icons anywhere in src (must use Pencil or EditButton)", () => {
    const files = collectFiles(SRC_ROOT, new Set([".ts", ".tsx"]));
    expect(files.length).toBeGreaterThan(80);
    expect(scanViolations(files, DEPRECATED_EDIT_ICON_RE)).toEqual([]);
  });

  it("forbids hand-assembled <Button>/<IconButton> with semantic action icons across src", () => {
    const files = [
      ...collectFiles(path.join(SRC_ROOT, "app"), new Set([".ts", ".tsx"])),
      ...collectFiles(path.join(SRC_ROOT, "modules"), new Set([".ts", ".tsx"])),
      ...collectFiles(path.join(SRC_ROOT, "shared", "ui"), new Set([".ts", ".tsx"])).filter(
        (f) => relPath(f) !== "shared/ui/ActionButtons.tsx"
      ),
    ];
    expect(files.length).toBeGreaterThan(60);
    expect(scanSemanticActionButtonViolations(files)).toEqual([]);
  });

  it("forbids raw <button> HTML tags in src/app and src/modules (must use @/shared/ui primitives)", () => {
    const files = [
      ...collectFiles(path.join(SRC_ROOT, "app"), new Set([".ts", ".tsx"])),
      ...collectFiles(path.join(SRC_ROOT, "modules"), new Set([".ts", ".tsx"])),
    ];
    expect(files.length).toBeGreaterThan(50);
    expect(scanViolations(files, RAW_BUTTON_RE)).toEqual([]);
  });

  it("restricts raw <button> inside src/shared/ui strictly to BaseButton and excluded window/form controls", () => {
    const allowedRawButtonFiles = new Set([
      "shared/ui/BaseButton.tsx",
      "shared/ui/CaptionButton.tsx",
      "shared/ui/Input.tsx",
      "shared/ui/Select.tsx",
      "shared/ui/Switch.tsx",
    ]);
    const uiFiles = collectFiles(
      path.join(SRC_ROOT, "shared", "ui"),
      new Set([".ts", ".tsx"])
    ).filter((f) => !allowedRawButtonFiles.has(relPath(f)));

    expect(uiFiles.length).toBeGreaterThan(10);
    expect(scanViolations(uiFiles, RAW_BUTTON_RE)).toEqual([]);
  });

  it("forbids hardcoded #hex, rgb/rgba(), and hsl/hsla() colors outside src/shared/theme", () => {
    const allowedThemeFiles = new Set([
      "shared/theme/tokens.css",
      "shared/theme/palette.ts",
    ]);
    const files = collectFiles(
      SRC_ROOT,
      new Set([".ts", ".tsx", ".css"])
    ).filter((f) => !allowedThemeFiles.has(relPath(f)));

    expect(files.length).toBeGreaterThan(80);
    expect(scanViolations(files, HARDCODED_COLOR_LITERAL_RE)).toEqual([]);
  });

  it("forbids raw Tailwind color palette classes anywhere in src (must use ct-* semantic tokens)", () => {
    const files = collectFiles(SRC_ROOT, new Set([".ts", ".tsx"]));
    expect(files.length).toBeGreaterThan(80);
    expect(scanViolations(files, RAW_TAILWIND_COLOR_CLASS_RE)).toEqual([]);
  });

  it("forbids raw <select> and <textarea> anywhere in src (must use @/shared/ui primitives)", () => {
    const files = collectFiles(SRC_ROOT, new Set([".ts", ".tsx"]));
    expect(files.length).toBeGreaterThan(80);
    expect(scanViolations(files, RAW_SELECT_TEXTAREA_RE)).toEqual([]);
  });

  it("forbids raw <kbd> outside src/shared/ui/Kbd.tsx (must use Kbd or ShortcutKeycaps)", () => {
    const files = collectFiles(SRC_ROOT, new Set([".ts", ".tsx"])).filter(
      (f) => relPath(f) !== "shared/ui/Kbd.tsx"
    );
    expect(files.length).toBeGreaterThan(80);
    expect(scanViolations(files, RAW_KBD_RE)).toEqual([]);
  });

  it("forbids raw <input> in src/app and src/modules except documented inline allowlist", () => {
    const allowedRawInputFiles = new Set([
      "modules/workspace/components/CommandPalette.tsx",
      "modules/workspace/components/TabItem.tsx",
    ]);
    const files = [
      ...collectFiles(path.join(SRC_ROOT, "app"), new Set([".ts", ".tsx"])),
      ...collectFiles(path.join(SRC_ROOT, "modules"), new Set([".ts", ".tsx"])),
    ].filter((f) => !allowedRawInputFiles.has(relPath(f)));

    expect(files.length).toBeGreaterThan(50);
    expect(scanViolations(files, RAW_INPUT_RE)).toEqual([]);
  });

  it("forbids hardcoded arbitrary z-[...] classes outside src/shared/defaults.ts (must use UI_Z_INDEX)", () => {
    const files = collectFiles(SRC_ROOT, new Set([".ts", ".tsx"])).filter(
      (f) => relPath(f) !== "shared/defaults.ts"
    );
    expect(files.length).toBeGreaterThan(80);
    expect(scanViolations(files, ARBITRARY_Z_INDEX_RE)).toEqual([]);
  });

  it("forbids native HTML title= on raw HTML tags across src (must use data-tooltip or <Tooltip />)", () => {
    const files = collectFiles(SRC_ROOT, new Set([".ts", ".tsx"]));
    expect(files.length).toBeGreaterThan(80);
    expect(scanRawHtmlTitleViolations(files)).toEqual([]);
  });

  it("enforces module boundary: src/shared must never import from src/modules or src/app", () => {
    const sharedFiles = collectFiles(
      path.join(SRC_ROOT, "shared"),
      new Set([".ts", ".tsx"])
    );
    expect(scanViolations(sharedFiles, FORBIDDEN_SHARED_IMPORT_RE)).toEqual([]);
  });

  it("keeps dark and light theme color tokens in 1:1 parity in tokens.css", () => {
    const css = fs.readFileSync(
      path.join(SRC_ROOT, "shared/theme/tokens.css"),
      "utf8"
    );
    const [darkBlock = "", lightBlock = ""] = css.split(':root[data-theme="light"]');
    const extractColorVars = (block: string): string[] =>
      Array.from(block.matchAll(/(--ct-[a-z0-9-]+)\s*:/g), (m) => m[1])
        .filter((name) => !name.startsWith("--ct-radius-"))
        .sort();

    const darkVars = extractColorVars(darkBlock);
    const lightVars = extractColorVars(lightBlock);

    expect(darkVars.length).toBeGreaterThan(40);
    expect(lightVars).toEqual(darkVars);
  });
});
