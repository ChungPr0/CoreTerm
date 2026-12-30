import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(HERE, "../../..");

const RAW_BUTTON_RE = /<button\b/;
const HARDCODED_COLOR_LITERAL_RE =
  /(?<!&)#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\s*\(/;
const RAW_TAILWIND_COLOR_CLASS_RE =
  /(?<![\w-])(?:[\w-]+:)*(?:bg|text|border|ring|divide|from|via|to|shadow|stroke|fill|accent|caret|outline|placeholder|decoration)-(?:slate|gray|zinc|neutral|stone|sky|blue|indigo|violet|purple|fuchsia|pink|rose|red|emerald|green|lime|amber|yellow|orange|cyan|teal|white|black)(?:-\d+|\/\d+|(?![\w-]))/;
const FORBIDDEN_SHARED_IMPORT_RE =
  /\bfrom\s+["'](?:@\/(?:modules|app)\/|\.\.\/(?:\.\.\/)+(?:modules|app)\/)/;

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
