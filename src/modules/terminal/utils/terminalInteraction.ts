import type { IBufferRange, ILink, ILinkHandler, ILinkProvider, Terminal } from "@xterm/xterm";
import {
  TERM_PASTE_PREVIEW_MAX_CHARS,
  TERM_PASTE_PREVIEW_MAX_LINES,
  TERM_PASTE_WARN_BYTES,
  TERM_URL_MAX_WRAPPED_SCAN_LINES,
} from "@/shared/defaults";
import { DEFAULT_KEYBINDINGS, eventToMouseClickChord } from "@/shared/utils/shortcuts";
import type {
  TerminalLinkClickMode,
  TerminalLinkMiddleClickMode,
  WarnPasteMultilineMode,
} from "@/modules/settings";

export interface TerminalPastePlan {
  text: string;
  byteLength: number;
  lineCount: number;
  warnLarge: boolean;
  warnMultiline: boolean;
  warnUnsafeChars: boolean;
  needsConfirmation: boolean;
  preview: string;
}

export interface EvaluateTerminalPasteOpts {
  trimWhitespace: boolean;
  warnLarge: boolean;
  warnMultiline: WarnPasteMultilineMode;
  bracketedPasteActive: boolean;
}

export interface DetectedHttpUrl {
  url: string;
  startIndex: number;
  endIndex: number;
}

export interface DetectedTerminalUrl {
  kind: "url";
  raw: string;
  url: string;
  startIndex: number;
  endIndex: number;
}

export interface DetectedTerminalPath {
  kind: "path";
  raw: string;
  path: string;
  line?: number;
  col?: number;
  isExplicitDir: boolean;
  startIndex: number;
  endIndex: number;
}

export type DetectedTerminalLink = DetectedTerminalUrl | DetectedTerminalPath;

export type TerminalLinkActionMode = "menu" | "primary" | "system_default";

export interface TerminalLinkClickSettings {
  clickMode: TerminalLinkClickMode;
  middleClickMode: TerminalLinkMiddleClickMode;
  openLinkChord?: string;
  openLinkExternalChord?: string;
}

export interface TerminalLinkActivation {
  link: DetectedTerminalLink;
  event: MouseEvent;
  bufferLineNumber: number;
  action: TerminalLinkActionMode;
}

const HTTP_URL_RE = /https?:\/\/[^\s<>"'`\x00-\x1f\x7f]+/gi;
const FILE_URL_RE = /file:\/\/(?:localhost)?\/[^\s<>"'`\x00-\x1f\x7f]+/gi;
const UNSAFE_PASTE_CHARS_RE =
  /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const BRACKETED_PASTE_MARKER_RE = /(?:\x1b\[|\x9b)20[01]~/g;
const STRIP_CONTROL_OR_BIDI_RE =
  /[\x00-\x08\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;
const ALT_LINE_BREAK_RE = /[\x0b\x0c\u2028\u2029]/g;
const TRAILING_PUNCT_CHARS = new Set([".", ",", ";", ":", "!", "?"]);
const CLOSING_TO_OPENING: Record<string, string> = {
  ")": "(",
  "]": "[",
  "}": "{",
};

const KNOWN_EXTENSIONLESS_FILES = new Set([
  "makefile",
  "dockerfile",
  "jenkinsfile",
  "vagrantfile",
  "procfile",
  "gemfile",
  "rakefile",
  "license",
  "readme",
  "changelog",
  "authors",
  "contributing",
  "notice",
  "hosts",
  "passwd",
  "group",
  "shadow",
  "fstab",
  "sudoers",
  "crontab",
  "bashrc",
  "zshrc",
  "profile",
  "config",
]);

const MAX_LINE_NUMBER = 10_000_000;
const MAX_COL_NUMBER = 100_000;

export function trimTerminalPasteText(text: string): string {
  return text.replace(/[ \t]+(\r?\n)/g, "$1").replace(/[ \t]+$/, "");
}

/** Neutralizes bracketed-paste breakout markers, C0/C1 control bytes, and Bidi overrides. */
export function sanitizeTerminalPasteText(text: string): string {
  return text
    .replace(BRACKETED_PASTE_MARKER_RE, "")
    .replace(/\x85/g, "\n")
    .replace(ALT_LINE_BREAK_RE, "\n")
    .replace(STRIP_CONTROL_OR_BIDI_RE, "");
}

function formatVisiblePreviewChar(ch: string): string {
  const code = ch.charCodeAt(0);
  if (code === 0x1b) return "\\x1b";
  if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
    return `\\x${code.toString(16).padStart(2, "0")}`;
  }
  return `\\u${code.toString(16).padStart(4, "0")}`;
}

function buildPastePreview(rawText: string): string {
  const visible = rawText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g,
      formatVisiblePreviewChar
    );
  const lines = visible.split("\n");
  const slicedLines = lines.slice(0, TERM_PASTE_PREVIEW_MAX_LINES);
  let out = slicedLines.join("\n");
  let truncated = lines.length > TERM_PASTE_PREVIEW_MAX_LINES;
  if (out.length > TERM_PASTE_PREVIEW_MAX_CHARS) {
    out = out.slice(0, TERM_PASTE_PREVIEW_MAX_CHARS);
    truncated = true;
  }
  return truncated ? `${out}…` : out;
}

export function evaluateTerminalPaste(
  rawText: string,
  opts: EvaluateTerminalPasteOpts
): TerminalPastePlan {
  if (!rawText) {
    return {
      text: "",
      byteLength: 0,
      lineCount: 0,
      warnLarge: false,
      warnMultiline: false,
      warnUnsafeChars: false,
      needsConfirmation: false,
      preview: "",
    };
  }

  const warnUnsafeChars = UNSAFE_PASTE_CHARS_RE.test(rawText);
  const sanitized = sanitizeTerminalPasteText(rawText);
  const text = opts.trimWhitespace ? trimTerminalPasteText(sanitized) : sanitized;
  if (!text) {
    return {
      text: "",
      byteLength: 0,
      lineCount: 0,
      warnLarge: false,
      warnMultiline: false,
      warnUnsafeChars: false,
      needsConfirmation: false,
      preview: "",
    };
  }

  const byteLength = new TextEncoder().encode(text).byteLength;
  const hasNewline = /\r|\n/.test(text);
  const lineCount = text.split(/\r\n|\r|\n/).length;
  const warnLarge = opts.warnLarge && byteLength > TERM_PASTE_WARN_BYTES;
  const warnMultiline =
    hasNewline &&
    (opts.warnMultiline === "always" ||
      (opts.warnMultiline === "bracketed_disabled" && !opts.bracketedPasteActive));
  const needsConfirmation = warnLarge || warnMultiline || warnUnsafeChars;

  return {
    text,
    byteLength,
    lineCount,
    warnLarge,
    warnMultiline,
    warnUnsafeChars,
    needsConfirmation,
    preview: needsConfirmation ? buildPastePreview(warnUnsafeChars ? rawText : text) : "",
  };
}

export function normalizeSafeHttpUrl(candidate: string): string | null {
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (/[\x00-\x20\x7f"\\]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      !parsed.hostname
    ) {
      return null;
    }
    const href = parsed.href;
    if (
      parsed.pathname === "/" &&
      !parsed.search &&
      !parsed.hash &&
      !trimmed.endsWith("/")
    ) {
      return href.slice(0, -1);
    }
    return href;
  } catch {
    return null;
  }
}

export function isSafeHttpUrl(candidate: string): boolean {
  return normalizeSafeHttpUrl(candidate) !== null;
}

function countChar(str: string, target: string): number {
  let count = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === target) count++;
  }
  return count;
}

function stripUnbalancedTrailingPunctuation(raw: string): string {
  let end = raw.length;
  while (end > 0) {
    const ch = raw[end - 1];
    if (TRAILING_PUNCT_CHARS.has(ch)) {
      end--;
      continue;
    }
    const openCh = CLOSING_TO_OPENING[ch];
    if (openCh) {
      const slice = raw.slice(0, end);
      if (countChar(slice, ch) > countChar(slice, openCh)) {
        end--;
        continue;
      }
    }
    break;
  }
  return raw.slice(0, end);
}

export function extractHttpUrlsFromText(text: string): DetectedHttpUrl[] {
  if (!text || (!text.includes("http://") && !text.includes("https://") && !/https?:\/\//i.test(text))) {
    return [];
  }
  const results: DetectedHttpUrl[] = [];
  HTTP_URL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HTTP_URL_RE.exec(text)) !== null) {
    const cleaned = stripUnbalancedTrailingPunctuation(match[0]);
    const normalized = normalizeSafeHttpUrl(cleaned);
    if (!normalized) continue;
    results.push({
      url: normalized,
      startIndex: match.index,
      endIndex: match.index + cleaned.length,
    });
  }
  return results;
}

function parsePositiveInt(raw: string | undefined, max: number): number | undefined {
  if (!raw) return undefined;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1 || n > max) return undefined;
  return n;
}

/** Splits optional `:line`, `:line:col`, `#Lline`, `#LlineCcol`, `(line,col)`, or `(line)` suffix from a path. */
export function parsePathLocationSuffix(raw: string): {
  path: string;
  line?: number;
  col?: number;
} {
  // `#L12`, `#L12C5`, `#L12-L20`
  const hashMatch = raw.match(/^(.*?)#L(\d+)(?:C(\d+)|-L\d+)?$/i);
  if (hashMatch && hashMatch[1]) {
    const line = parsePositiveInt(hashMatch[2], MAX_LINE_NUMBER);
    const col = parsePositiveInt(hashMatch[3], MAX_COL_NUMBER);
    if (line !== undefined) {
      return { path: hashMatch[1], line, ...(col !== undefined ? { col } : {}) };
    }
  }

  // `(12,5)` or `(12)`
  const parenMatch = raw.match(/^(.*?)\((\d+)(?:,(\d+))?\)$/);
  if (parenMatch && parenMatch[1]) {
    const line = parsePositiveInt(parenMatch[2], MAX_LINE_NUMBER);
    const col = parsePositiveInt(parenMatch[3], MAX_COL_NUMBER);
    if (line !== undefined) {
      return { path: parenMatch[1], line, ...(col !== undefined ? { col } : {}) };
    }
  }

  // `:12:5` or `:12` (preserve Windows drive `C:`)
  const colonMatch = raw.match(/^(.*?):(\d+)(?::(\d+))?$/);
  if (colonMatch && colonMatch[1] && !/^[A-Za-z]$/.test(colonMatch[1])) {
    const line = parsePositiveInt(colonMatch[2], MAX_LINE_NUMBER);
    const col = parsePositiveInt(colonMatch[3], MAX_COL_NUMBER);
    if (line !== undefined) {
      return { path: colonMatch[1], line, ...(col !== undefined ? { col } : {}) };
    }
  }

  return { path: raw };
}

function overlapsRange(
  ranges: Array<[number, number]>,
  start: number,
  end: number
): boolean {
  for (const [rs, re] of ranges) {
    if (start < re && end > rs) return true;
  }
  return false;
}

function hasFileExtension(segment: string): boolean {
  const dotIdx = segment.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === segment.length - 1) return false;
  const ext = segment.slice(dotIdx + 1);
  return /^[A-Za-z][A-Za-z0-9]{0,11}$/.test(ext);
}

function isDotFile(segment: string): boolean {
  return /^\.[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(segment);
}

function isValidPathCandidate(
  pathOnly: string,
  hasLocationSuffix: boolean,
  isExplicitDir: boolean
): boolean {
  if (!pathOnly || pathOnly.length > 2048) return false;
  if (/[\x00-\x1f\x7f"<>|?*]/.test(pathOnly)) return false;
  // Reject UNC / double-slash / device prefixes
  if (
    pathOnly.startsWith("//") ||
    pathOnly.startsWith("\\\\") ||
    pathOnly.startsWith("\\\\?\\") ||
    pathOnly.startsWith("\\\\.\\")
  ) {
    return false;
  }

  // 1. Windows absolute path: `C:\...` or `D:/...`
  if (/^[A-Za-z]:[\\/]/.test(pathOnly)) {
    const rest = pathOnly.slice(3);
    if (!rest) return isExplicitDir;
    // Reject `C:\` followed by stray colons
    if (rest.includes(":")) return false;
    return true;
  }

  // 2. Home-relative path: `~/...` or `~\...`
  if (pathOnly.startsWith("~/") || pathOnly.startsWith("~\\")) {
    return pathOnly.length > 2 || isExplicitDir;
  }

  // 3. Explicit relative path: `./...`, `../...`, `.\...`, `..\...`
  if (/^\.\.?[\\/]/.test(pathOnly)) {
    const body = pathOnly.replace(/^\.\.?[\\/]+/, "");
    return body.length > 0 && !body.includes(":");
  }

  // Reject any remaining colons inside non-Windows paths (e.g. `12:34:56`, `host:port`, `git@host:org/repo`)
  if (pathOnly.includes(":")) return false;

  // 4. POSIX absolute path: `/...`
  if (pathOnly.startsWith("/")) {
    if (pathOnly === "/" || pathOnly.startsWith("/*") || pathOnly.startsWith("//")) {
      return false;
    }
    const clean = pathOnly.replace(/\/+$/, "");
    const segments = clean.split("/").filter(Boolean);
    if (segments.length === 0) return false;
    if (segments.length >= 2) {
      // Reject pure-numeric ratios like `/1/2`
      if (segments.every((s) => /^\d+$/.test(s))) return false;
      return true;
    }
    // Single-segment POSIX path like `/etc/` or `/.env` or `/init.sh` (rejects CLI flags `/s`, `/w`, `/help`)
    const seg = segments[0];
    return isExplicitDir || hasLocationSuffix || isDotFile(seg) || hasFileExtension(seg);
  }

  // 5. Implicit workspace-relative path: must have at least one directory separator (`/` or `\`)
  if (!pathOnly.includes("/") && !pathOnly.includes("\\")) {
    return false;
  }
  const clean = pathOnly.replace(/[\\/]+$/, "");
  const segments = clean.split(/[\\/]/).filter(Boolean);
  if (segments.length < 2) return false;
  // Reject dates or numeric ratios like `2026/01/01` or `12/31`
  if (segments.every((s) => /^\d+$/.test(s))) return false;
  // Ensure every segment looks like a plausible path segment (no leading `-` flag combos)
  if (segments[0].startsWith("-")) return false;

  const leaf = segments[segments.length - 1];
  if (isExplicitDir || hasLocationSuffix) return true;
  if (hasFileExtension(leaf) || isDotFile(leaf)) return true;
  if (KNOWN_EXTENSIONLESS_FILES.has(leaf.toLowerCase())) return true;
  return false;
}

const QUOTED_PATH_RE =
  /(["'])((?:[A-Za-z]:[\\/]|~[\\/]|\.\.?[\\/]|\/)[^"'\r\n\x00-\x1f\x7f<>|*?]{1,512})\1((?::\d+(?::\d+)?|#L\d+(?:C\d+)?|\(\d+(?:,\d+)?\))?)/g;

const UNQUOTED_TOKEN_RE = /[^\s\x00-\x1f\x7f]+/g;
const LEADING_TRIM_CHARS = new Set(["(", "[", "{", "<", '"', "'", "`", ",", ";"]);

function stripLeadingDelimiters(token: string): { slice: string; offset: number } {
  let start = 0;
  while (start < token.length && LEADING_TRIM_CHARS.has(token[start])) {
    start++;
  }
  // Handle `key=value` or `file:path` or `href="path"` prefixes cleanly without breaking `C:\...`
  const rest = token.slice(start);
  const eqIdx = rest.indexOf("=");
  if (eqIdx > 0 && eqIdx < rest.length - 1 && /^[A-Za-z0-9._-]+$/.test(rest.slice(0, eqIdx))) {
    start += eqIdx + 1;
    while (start < token.length && LEADING_TRIM_CHARS.has(token[start])) {
      start++;
    }
  }
  return { slice: token.slice(start), offset: start };
}

function isDisallowedEnclosingToken(token: string): boolean {
  // Reject non-http/file URL schemes (`ssh://`, `git://`, `ftp://`, `ws://`, `mailto:`)
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(token) && !/^file:\/\//i.test(token)) {
    return true;
  }
  // Reject git/scp SSH specs like `git@github.com:org/repo.git` or `user@host:dir/file`
  if (/^[^\s@\\/]+@[^\s:\\/]+:[^\\/]/.test(token)) {
    return true;
  }
  return false;
}

/** Extracts all clickable Web URLs and local/remote file & folder paths from a logical terminal line. */
export function extractTerminalLinksFromText(text: string): DetectedTerminalLink[] {
  if (!text) return [];
  const results: DetectedTerminalLink[] = [];
  const occupied: Array<[number, number]> = [];

  // 1. Web URLs (`http://` and `https://`) first so paths inside URLs are never double-matched.
  for (const item of extractHttpUrlsFromText(text)) {
    results.push({
      kind: "url",
      raw: text.slice(item.startIndex, item.endIndex),
      url: item.url,
      startIndex: item.startIndex,
      endIndex: item.endIndex,
    });
    occupied.push([item.startIndex, item.endIndex]);
  }

  // 2. Local `file://` URLs (`file:///D:/path/to/file.ts:12`, `file://localhost/etc/hosts`)
  if (/file:\/\//i.test(text)) {
    FILE_URL_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = FILE_URL_RE.exec(text)) !== null) {
      const cleaned = stripUnbalancedTrailingPunctuation(m[0]);
      const startIndex = m.index;
      const endIndex = startIndex + cleaned.length;
      if (overlapsRange(occupied, startIndex, endIndex)) continue;
      const parsed = parsePathLocationSuffix(cleaned);
      results.push({
        kind: "path",
        raw: cleaned,
        path: parsed.path,
        ...(parsed.line !== undefined ? { line: parsed.line } : {}),
        ...(parsed.col !== undefined ? { col: parsed.col } : {}),
        isExplicitDir: parsed.path.endsWith("/") || parsed.path.endsWith("\\"),
        startIndex,
        endIndex,
      });
      occupied.push([startIndex, endIndex]);
    }
  }

  // 3. Quoted paths (supports spaces inside quotes, e.g. `"C:\Program Files\App\config.json":10`)
  if (text.includes('"') || text.includes("'")) {
    QUOTED_PATH_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = QUOTED_PATH_RE.exec(text)) !== null) {
      const inner = m[2];
      const suffix = m[3] ?? "";
      // Underline symmetrically from opening quote through suffix when `:line` is outside quotes,
      // while keeping `raw` quote-free for clean hover pill display.
      const startIndex = suffix ? m.index : m.index + 1;
      const endIndex = suffix
        ? m.index + m[0].length
        : m.index + 1 + inner.length;
      if (overlapsRange(occupied, startIndex, endIndex)) continue;

      const combined = suffix ? `${inner}${suffix}` : inner;
      const parsed = parsePathLocationSuffix(combined);
      const isExplicitDir = parsed.path.endsWith("/") || parsed.path.endsWith("\\");
      if (!isValidPathCandidate(parsed.path, parsed.line !== undefined, isExplicitDir)) {
        continue;
      }
      results.push({
        kind: "path",
        raw: combined,
        path: parsed.path,
        ...(parsed.line !== undefined ? { line: parsed.line } : {}),
        ...(parsed.col !== undefined ? { col: parsed.col } : {}),
        isExplicitDir,
        startIndex,
        endIndex,
      });
      occupied.push([startIndex, endIndex]);
    }
  }

  // 4. Unquoted file & folder paths
  UNQUOTED_TOKEN_RE.lastIndex = 0;
  let tokenMatch: RegExpExecArray | null;
  while ((tokenMatch = UNQUOTED_TOKEN_RE.exec(text)) !== null) {
    const token = tokenMatch[0];
    if (isDisallowedEnclosingToken(token)) continue;

    const { slice, offset } = stripLeadingDelimiters(token);
    if (!slice) continue;

    // Also strip trailing matching quote/backtick before punctuation stripping
    let candidate = slice;
    while (
      candidate.length > 0 &&
      (candidate.endsWith('"') || candidate.endsWith("'") || candidate.endsWith("`") || candidate.endsWith(">"))
    ) {
      candidate = candidate.slice(0, -1);
    }
    candidate = stripUnbalancedTrailingPunctuation(candidate);
    if (!candidate) continue;

    let startIndex = tokenMatch.index + offset;
    let endIndex = startIndex + candidate.length;

    // Support `prefix:src/App.tsx:10` (e.g. `error:src/App.tsx:10` or `user@host:/var/log$`)
    // Only split on `:` when the prefix is not a Windows drive letter and not already a valid path.
    let parsed = parsePathLocationSuffix(candidate);
    let isExplicitDir = parsed.path.endsWith("/") || parsed.path.endsWith("\\");
    if (!isValidPathCandidate(parsed.path, parsed.line !== undefined, isExplicitDir)) {
      const colonIdx = candidate.indexOf(":");
      if (colonIdx > 1 && colonIdx < candidate.length - 1) {
        const afterColon = candidate.slice(colonIdx + 1);
        const beforeColon = candidate.slice(0, colonIdx);
        // Never extract `org/repo` from `git@host:org/repo` (already filtered above, double-guard here).
        if (!beforeColon.includes("@") || afterColon.startsWith("/")) {
          const cleanedSub = stripUnbalancedTrailingPunctuation(
            afterColon.replace(/[$#%>]+$/, "")
          );
          if (cleanedSub) {
            const subParsed = parsePathLocationSuffix(cleanedSub);
            const subDir = subParsed.path.endsWith("/") || subParsed.path.endsWith("\\");
            if (isValidPathCandidate(subParsed.path, subParsed.line !== undefined, subDir)) {
              startIndex += colonIdx + 1;
              endIndex = startIndex + cleanedSub.length;
              candidate = cleanedSub;
              parsed = subParsed;
              isExplicitDir = subDir;
            } else {
              continue;
            }
          } else {
            continue;
          }
        } else {
          continue;
        }
      } else {
        continue;
      }
    }

    if (overlapsRange(occupied, startIndex, endIndex)) continue;

    results.push({
      kind: "path",
      raw: candidate,
      path: parsed.path,
      ...(parsed.line !== undefined ? { line: parsed.line } : {}),
      ...(parsed.col !== undefined ? { col: parsed.col } : {}),
      isExplicitDir,
      startIndex,
      endIndex,
    });
    occupied.push([startIndex, endIndex]);
  }

  results.sort((a, b) => a.startIndex - b.startIndex);
  return results;
}

export function isCtrlActivation(event: MouseEvent): boolean {
  return (event.ctrlKey || event.metaKey) && !event.altKey;
}

const DEFAULT_LINK_CLICK_SETTINGS: TerminalLinkClickSettings = {
  clickMode: "menu",
  middleClickMode: "open",
};

/** Resolves the link action (`menu` | `primary` | `system_default`) for a mouse click event, or `null` to ignore. */
export function resolveTerminalLinkMouseAction(
  event: MouseEvent,
  settings: TerminalLinkClickSettings = DEFAULT_LINK_CLICK_SETTINGS
): TerminalLinkActionMode | null {
  if (event.detail > 1) return null;
  const button = event.button ?? 0;

  if (button === 1) {
    if (event.altKey || event.ctrlKey || event.metaKey) return null;
    if (settings.middleClickMode === "menu") return "menu";
    if (settings.middleClickMode === "open") {
      return event.shiftKey ? "system_default" : "primary";
    }
    return null;
  }

  if (button !== 0) return null;

  const clickChord = eventToMouseClickChord(event);
  if (clickChord !== null) {
    const openChord = settings.openLinkChord ?? DEFAULT_KEYBINDINGS.termOpenLink;
    const externalChord =
      settings.openLinkExternalChord ?? DEFAULT_KEYBINDINGS.termOpenLinkExternal;
    if (clickChord === openChord) return "primary";
    if (clickChord === externalChord) return "system_default";
    return null;
  }

  if (settings.clickMode === "menu") return "menu";
  if (settings.clickMode === "open") return "primary";
  return null;
}

/** Prevents xterm SelectionService from extending a stale click anchor into a Shift-selection when Shift is part of a link-click chord. */
export function shouldResetSelectionAnchorOnLinkMouseDown(opts: {
  event: MouseEvent;
  hasSelection: boolean;
  hasHoveredLink: boolean;
  detectUrls: boolean;
  settings: TerminalLinkClickSettings;
}): boolean {
  if (
    !opts.detectUrls ||
    !opts.hasHoveredLink ||
    opts.hasSelection ||
    (opts.event.button ?? 0) !== 0 ||
    !opts.event.shiftKey
  ) {
    return false;
  }
  return resolveTerminalLinkMouseAction(opts.event, opts.settings) !== null;
}

function terminalHasSelection(term: Terminal): boolean {
  if (typeof term.hasSelection === "function" && term.hasSelection()) {
    return true;
  }
  if (typeof term.getSelection === "function" && term.getSelection().length > 0) {
    return true;
  }
  return false;
}

function readLogicalLineAt(buffer: Terminal["buffer"]["active"], targetIdx: number) {
  const targetLine = buffer.getLine(targetIdx);
  if (!targetLine) return null;

  let startIdx = targetIdx;
  while (
    startIdx > 0 &&
    targetIdx - startIdx < TERM_URL_MAX_WRAPPED_SCAN_LINES &&
    buffer.getLine(startIdx)?.isWrapped
  ) {
    startIdx--;
  }

  let endIdx = targetIdx;
  while (
    endIdx + 1 < buffer.length &&
    endIdx - targetIdx < TERM_URL_MAX_WRAPPED_SCAN_LINES &&
    buffer.getLine(endIdx + 1)?.isWrapped
  ) {
    endIdx++;
  }

  const segments: Array<{ lineIdx: number; text: string; startOffset: number }> = [];
  let combined = "";
  for (let i = startIdx; i <= endIdx; i++) {
    const line = buffer.getLine(i);
    if (!line) break;
    const isLast = i === endIdx;
    const segText = line.translateToString(isLast);
    segments.push({ lineIdx: i, text: segText, startOffset: combined.length });
    combined += segText;
  }

  return { startIdx, segments, combined };
}

function sameDetectedLink(a: DetectedTerminalLink, b: DetectedTerminalLink): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "url" && b.kind === "url") return a.url === b.url;
  if (a.kind === "path" && b.kind === "path") {
    return a.path === b.path && a.line === b.line && a.col === b.col;
  }
  return false;
}

export function createTerminalLinkProvider(
  term: Terminal,
  opts: {
    getClickSettings?: () => TerminalLinkClickSettings;
    onActivateLink: (activation: TerminalLinkActivation) => void;
    onHoverChange?: (link: DetectedTerminalLink | null) => void;
  }
): ILinkProvider {
  return {
    provideLinks(bufferLineNumber: number, callback: (links: ILink[] | undefined) => void) {
      const buffer = term.buffer.active;
      const logical = readLogicalLineAt(buffer, bufferLineNumber - 1);
      if (!logical) {
        callback(undefined);
        return;
      }

      const detected = extractTerminalLinksFromText(logical.combined);
      if (detected.length === 0) {
        callback(undefined);
        return;
      }

      const mapOffsetToPos = (offset: number, inclusiveEnd: boolean) => {
        const targetOffset = inclusiveEnd ? Math.max(0, offset - 1) : offset;
        for (let s = logical.segments.length - 1; s >= 0; s--) {
          const seg = logical.segments[s];
          if (targetOffset >= seg.startOffset) {
            const col0 = targetOffset - seg.startOffset;
            return {
              x: col0 + 1,
              y: seg.lineIdx + 1,
            };
          }
        }
        return { x: 1, y: logical.startIdx + 1 };
      };

      const links: ILink[] = [];
      for (const item of detected) {
        const startPos = mapOffsetToPos(item.startIndex, false);
        const endPos = mapOffsetToPos(item.endIndex, true);
        if (bufferLineNumber < startPos.y || bufferLineNumber > endPos.y) {
          continue;
        }
        const range: IBufferRange = { start: startPos, end: endPos };
        const displayText = item.kind === "url" ? item.url : item.raw;
        links.push({
          range,
          text: displayText,
          decorations: {
            pointerCursor: true,
            underline: true,
          },
          activate: (event) => {
            if (terminalHasSelection(term)) return;

            const action = resolveTerminalLinkMouseAction(
              event,
              opts.getClickSettings?.() ?? DEFAULT_LINK_CLICK_SETTINGS
            );
            if (!action) return;

            const currentLogical = readLogicalLineAt(term.buffer.active, startPos.y - 1);
            const stillExists =
              currentLogical !== null &&
              extractTerminalLinksFromText(currentLogical.combined).some((d) =>
                sameDetectedLink(d, item)
              );
            if (!stillExists) {
              opts.onHoverChange?.(null);
              return;
            }
            // IMPORTANT: Never call event.stopPropagation() on mouseup here — xterm's
            // SelectionService listens on `document` for mouseup to tear down its mousemove listener.
            term.clearSelection?.();
            opts.onActivateLink({
              link: item,
              event,
              bufferLineNumber: startPos.y,
              action,
            });
          },
          hover: () => {
            opts.onHoverChange?.(item);
          },
          leave: () => {
            opts.onHoverChange?.(null);
          },
        });
      }

      callback(links.length > 0 ? links : undefined);
    },
  };
}

/** Legacy URL-only helper kept for backward compatibility. */
export function createTerminalUrlLinkProvider(
  term: Terminal,
  opts: {
    onOpenUrl: (url: string) => void;
    onHoverChange?: (url: string | null) => void;
  }
): ILinkProvider {
  return createTerminalLinkProvider(term, {
    getClickSettings: () => ({ clickMode: "ctrl_only", middleClickMode: "default" }),
    onActivateLink: ({ link, action }) => {
      if (link.kind === "url" && action !== "menu") {
        opts.onOpenUrl(link.url);
      }
    },
    onHoverChange: (link) => {
      opts.onHoverChange?.(link?.kind === "url" ? link.url : null);
    },
  });
}

export function createOsc8LinkHandler(opts: {
  enabled: () => boolean;
  hasSelection?: () => boolean;
  clearSelection?: () => void;
  getClickSettings?: () => TerminalLinkClickSettings;
  onActivateUrl?: (url: string, event: MouseEvent, action: TerminalLinkActionMode) => void;
  onOpenUrl?: (url: string) => void;
  onHoverChange?: (link: DetectedTerminalLink | null) => void;
  onHoverUrlChange?: (url: string | null) => void;
}): ILinkHandler {
  return {
    allowNonHttpProtocols: false,
    activate: (event, text) => {
      if (!opts.enabled()) return;
      if (opts.hasSelection?.()) return;

      const clickSettings =
        opts.getClickSettings?.() ??
        (opts.onActivateUrl
          ? DEFAULT_LINK_CLICK_SETTINGS
          : { clickMode: "ctrl_only", middleClickMode: "default" });
      const action = resolveTerminalLinkMouseAction(event, clickSettings);
      if (!action) return;

      const safeUrl = normalizeSafeHttpUrl(text);
      if (!safeUrl) return;

      // Never stopPropagation on mouseup so xterm's SelectionService cleans up document listeners.
      opts.clearSelection?.();
      if (opts.onActivateUrl) {
        opts.onActivateUrl(safeUrl, event, action);
      } else if (action !== "menu" && opts.onOpenUrl) {
        opts.onOpenUrl(safeUrl);
      }
    },
    hover: (_event, text) => {
      if (!opts.enabled()) return;
      const safeUrl = normalizeSafeHttpUrl(text);
      if (!safeUrl) return;
      opts.onHoverUrlChange?.(safeUrl);
      opts.onHoverChange?.({
        kind: "url",
        raw: text,
        url: safeUrl,
        startIndex: 0,
        endIndex: text.length,
      });
    },
    leave: () => {
      opts.onHoverUrlChange?.(null);
      opts.onHoverChange?.(null);
    },
  };
}
