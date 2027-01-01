import type { Terminal } from "@xterm/xterm";
import { LOCAL_HOST_ID } from "@/shared/defaults";
import type { TerminalTabItem } from "@/shared/types/ipc";
import { normalizeLocalPath, normalizePosixPath } from "@/shared/utils/path";
import { getTerminalInstance, getTerminalOscCwd } from "./terminalBufferRegistry";

const MAX_CWD_PROMPT_SCAN_LINES = 80;
const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;

function safeDecodeUriComponent(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function normalizeWindowsDriveFromPosix(rawPath: string): string {
  // `/C:/Users/foo` -> `C:\Users\foo`
  const slashDrive = rawPath.match(/^\/([A-Za-z]:)(?:\/(.*))?$/);
  if (slashDrive) {
    const drive = slashDrive[1].toUpperCase();
    const rest = (slashDrive[2] ?? "").replace(/\//g, "\\");
    return rest ? `${drive}\\${rest}` : `${drive}\\`;
  }
  // Git Bash / MINGW `/c/Users/foo` or WSL `/mnt/c/Users/foo`
  const mountDrive = rawPath.match(/^\/(?:mnt\/)?([A-Za-z])(?:\/(.*))?$/);
  if (mountDrive) {
    const drive = `${mountDrive[1].toUpperCase()}:`;
    const rest = (mountDrive[2] ?? "").replace(/\//g, "\\");
    return rest ? `${drive}\\${rest}` : `${drive}\\`;
  }
  return rawPath;
}

/** Parses OSC 7 (`file://host/path`) payload into a clean CWD string. */
export function parseOsc7Cwd(data: string, isLocal: boolean): string | null {
  const trimmed = data.trim();
  if (!trimmed || CONTROL_CHARS_RE.test(trimmed)) return null;
  if (!/^file:\/\//i.test(trimmed)) return null;

  const afterScheme = trimmed.slice(7);
  const slashIdx = afterScheme.indexOf("/");
  if (slashIdx < 0) return null;
  const rawPath = safeDecodeUriComponent(afterScheme.slice(slashIdx));
  if (!rawPath || CONTROL_CHARS_RE.test(rawPath)) return null;

  if (isLocal) {
    const winCandidate = normalizeWindowsDriveFromPosix(rawPath);
    if (/^[A-Za-z]:/.test(winCandidate)) {
      return normalizeLocalPath(winCandidate);
    }
    return normalizePosixPath(rawPath);
  }

  return normalizePosixPath(rawPath);
}

/** Parses ConEmu / Windows Terminal OSC 9;9;<path> payload. Returns null for non-CWD OSC 9 messages. */
export function parseOsc9Cwd(data: string, isLocal: boolean): string | null {
  if (!data.startsWith("9;")) return null;
  let pathPart = data.slice(2).trim();
  if (
    pathPart.length >= 2 &&
    ((pathPart.startsWith('"') && pathPart.endsWith('"')) ||
      (pathPart.startsWith("'") && pathPart.endsWith("'")))
  ) {
    pathPart = pathPart.slice(1, -1).trim();
  }
  if (!pathPart || CONTROL_CHARS_RE.test(pathPart)) return null;

  if (isLocal) {
    if (/^[A-Za-z]:/.test(pathPart)) {
      return normalizeLocalPath(pathPart);
    }
    const winCandidate = normalizeWindowsDriveFromPosix(pathPart);
    if (/^[A-Za-z]:/.test(winCandidate)) {
      return normalizeLocalPath(winCandidate);
    }
    return normalizePosixPath(pathPart);
  }

  return normalizePosixPath(pathPart);
}

/** Extracts a working directory from a single logical (unwrapped) terminal prompt line. */
export function extractCwdFromPromptLine(lineText: string, isLocal: boolean): string | null {
  const trimmed = lineText.trim();
  if (!trimmed) return null;

  // PowerShell: `PS C:\Users\foo>` or `(venv) PS D:\path\to\dir>` or `PS Microsoft.PowerShell.Core\FileSystem::C:\foo>`
  const psMatch = trimmed.match(
    /^(?:\([^)\r\n]{1,40}\)\s+)?PS\s+(?:Microsoft\.PowerShell\.Core\\FileSystem::)?([A-Za-z]:[\\/][^\r\n<>|*?"]*?)>/
  );
  if (psMatch) {
    return normalizeLocalPath(psMatch[1]);
  }

  // CMD: `C:\Users\foo>`
  const cmdMatch = trimmed.match(/^([A-Za-z]:\\[^\r\n<>|*?"]*?)>/);
  if (cmdMatch) {
    return normalizeLocalPath(cmdMatch[1]);
  }

  // Modern Windows prompts (Starship / Oh-My-Posh / Powerline):
  // e.g. `D:\Workspace\core_term ❯`, `╭─ D:\Workspace\core_term (main)`, `[D:\Workspace\core_term] ➜`
  if (isLocal) {
    const modernWinPrompt = trimmed.match(
      /^(?:[╭┌╰└│─\s\[]+|(?:in|at)\s+)?([A-Za-z]:[\\/][^\r\n<>|*?"]+?(?=\s*(?:\]|❯|➜|›|λ|\son\s|\s\([^)]+\)|$)))\s*(?:\]|(?:\([^)\r\n]{1,48}\)\s*)?[❯➜›λ]|$)/
    );
    if (
      modernWinPrompt &&
      /[❯➜›λ╭┌]/.test(trimmed) &&
      !trimmed.toLowerCase().startsWith("cd ") &&
      !trimmed.toLowerCase().startsWith("set-location ")
    ) {
      return normalizeLocalPath(modernWinPrompt[1].trim());
    }
  }

  // Git Bash / MINGW64 / MSYS2 header line: `user@host MINGW64 /d/Workspace/app (main)` or `user@host MINGW64 ~/app`
  const mingwMatch = trimmed.match(
    /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+\s+(?:MINGW(?:32|64)|MSYS|CLANG(?:32|64)|UCRT64)\s+(~(?:\/[^\s()]+)?|\/[^\s()]+)/
  );
  if (mingwMatch) {
    const raw = mingwMatch[1];
    if (isLocal && raw.startsWith("/")) {
      const converted = normalizeWindowsDriveFromPosix(raw);
      return /^[A-Za-z]:/.test(converted)
        ? normalizeLocalPath(converted)
        : normalizePosixPath(raw);
    }
    return normalizePosixPath(raw);
  }

  // Standard POSIX/SSH/WSL prompt: `user@host:/path/to/dir$` or `user@host:~/sub#` or `(venv) user@host:/app$`
  const sshPromptMatch = trimmed.match(
    /^(?:\([^)\r\n]{1,40}\)\s+)?[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:(~(?:\/[^\s$#%>]*)?|\/[^\s$#%>]*)\s*(?:\([^)\r\n]{1,40}\)\s*)?[$#%>❯➜›](?:\s|$)/
  );
  if (sshPromptMatch) {
    const raw = sshPromptMatch[1];
    if (isLocal && /^\/mnt\/[A-Za-z](?:\/|$)/.test(raw)) {
      return normalizeLocalPath(normalizeWindowsDriveFromPosix(raw));
    }
    return normalizePosixPath(raw);
  }

  // Bracketed prompt: `[user@host /etc/nginx]$` or `[/var/log]#`
  const bracketPromptMatch = trimmed.match(
    /^\[(?:[^\]\s]+@[^\]\s]+[\s:]+)?(~(?:\/[^\]\s]*)?|\/[^\]\s]*)\]\s*[$#%>❯➜›](?:\s|$)/
  );
  if (bracketPromptMatch) {
    const raw = bracketPromptMatch[1];
    if (isLocal && /^\/mnt\/[A-Za-z](?:\/|$)/.test(raw)) {
      return normalizeLocalPath(normalizeWindowsDriveFromPosix(raw));
    }
    return normalizePosixPath(raw);
  }

  // Starship / Fish / Zsh POSIX prompt: `~/projects/app ❯` or `/etc/nginx (main) ➜`
  const glyphPosixPrompt = trimmed.match(
    /^(?:[╭┌╰└│─\s]+)?(~(?:\/[^\s$#%>❯➜›()]+)?|\/[^\s$#%>❯➜›()]+)\s*(?:\([^)\r\n]{1,40}\)\s*)?[❯➜›λ](?:\s|$)/
  );
  if (glyphPosixPrompt) {
    const raw = glyphPosixPrompt[1];
    if (isLocal && /^\/mnt\/[A-Za-z](?:\/|$)/.test(raw)) {
      return normalizeLocalPath(normalizeWindowsDriveFromPosix(raw));
    }
    return normalizePosixPath(raw);
  }

  return null;
}

/** Extracts the directory argument from a `cd` / `Set-Location` / `pushd` command on a logical terminal line. */
export function extractCdCommandTarget(lineText: string): string | null {
  const trimmed = lineText.trim();
  if (!trimmed) return null;

  // Strip PowerShell (`>> `) / POSIX PS2 (`> `) continuation prompts or common shell prompts.
  let cmd = trimmed.replace(/^(?:>>|>)\s+/, "");
  if (cmd === trimmed) {
    const promptCut = trimmed.match(
      /^(?:(?:\([^)\r\n]{1,40}\)\s+)?PS\s+[^\r\n>]*?>\s*|[A-Za-z]:\\[^\r\n>]*?>\s*|[^\r\n]*?[$#%❯➜›λ]\s+)(.+)$/
    );
    if (promptCut) {
      cmd = promptCut[1].trim();
    }
  }

  const cdMatch = cmd.match(
    /^(?:cd(?:\s+\/d)?|set-location|sl|pushd)\s+(?:(?:-(?:literalpath|path))\s+)?(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s;&|]+))/i
  );
  if (!cdMatch) return null;
  const target = (cdMatch[1] ?? cdMatch[2] ?? cdMatch[3] ?? "").trim();
  if (!target || target === "-" || target.startsWith("-")) return null;
  return target;
}

interface LogicalBufferLine {
  startIdx: number;
  endIdx: number;
  text: string;
}

function readLogicalLineEndingAt(
  buffer: Terminal["buffer"]["active"],
  rowIdx: number
): LogicalBufferLine | null {
  if (rowIdx < 0 || rowIdx >= buffer.length) return null;
  const row = buffer.getLine(rowIdx);
  if (!row) return null;

  let startIdx = rowIdx;
  while (startIdx > 0 && buffer.getLine(startIdx)?.isWrapped) {
    startIdx--;
  }

  let endIdx = rowIdx;
  while (endIdx + 1 < buffer.length && buffer.getLine(endIdx + 1)?.isWrapped) {
    endIdx++;
  }

  let text = "";
  for (let i = startIdx; i <= endIdx; i++) {
    const line = buffer.getLine(i);
    if (!line) break;
    text += line.translateToString(i === endIdx);
  }
  return { startIdx, endIdx, text };
}

export interface ScannedPromptCwd {
  cwd: string;
  lineIdx: number;
}

/**
 * Scans backwards from a 0-indexed buffer line across unwrapped logical lines to find the
 * working directory and its anchor line index in effect at `fromLineIdx`, combining prompt paths
 * and `cd` commands.
 */
export function scanPromptCwdWithLineFromBuffer(
  buffer: Terminal["buffer"]["active"],
  fromLineIdx: number,
  isLocal: boolean,
  maxScanLines = MAX_CWD_PROMPT_SCAN_LINES
): ScannedPromptCwd | null {
  if (buffer.length === 0) return null;
  const clampedRow = Math.min(Math.max(0, fromLineIdx), buffer.length - 1);
  const clickedLogical = readLogicalLineEndingAt(buffer, clampedRow);
  if (!clickedLogical) return null;

  const collected: LogicalBufferLine[] = [];
  let cursor = clickedLogical.startIdx;
  let anchorCwd: string | null = null;
  let anchorLineIdx = -1;
  let scanned = 0;

  while (cursor >= 0 && scanned < maxScanLines) {
    const logical =
      cursor === clickedLogical.startIdx
        ? clickedLogical
        : readLogicalLineEndingAt(buffer, cursor);
    if (!logical) break;
    scanned++;
    collected.push(logical);

    const promptCwd = extractCwdFromPromptLine(logical.text, isLocal);
    if (promptCwd) {
      anchorCwd = promptCwd;
      anchorLineIdx = logical.endIdx;
      break;
    }

    cursor = logical.startIdx - 1;
  }

  // Replay collected logical lines top-to-bottom from the anchor prompt so any `cd` commands
  // above the clicked line (or chained on the same prompt line via `;`/`&&`) advance CWD accurately.
  let currentCwd = anchorCwd;
  let currentLineIdx = anchorLineIdx;
  for (let i = collected.length - 1; i >= 0; i--) {
    const logical = collected[i];
    const isClickedLine = logical.startIdx === clickedLogical.startIdx;
    const cdTarget = extractCdCommandTarget(logical.text);
    if (!cdTarget) continue;
    // On the clicked line itself, only apply `cd` if another command was chained after it (`;` / `&&`).
    if (isClickedLine && !/[;&]/.test(logical.text)) continue;

    const isAbsoluteCd = isLocal
      ? /^[A-Za-z]:[\\/]/.test(cdTarget) || cdTarget.startsWith("~") || cdTarget.startsWith("/")
      : cdTarget.startsWith("/") || cdTarget.startsWith("~");

    if (isAbsoluteCd || currentCwd) {
      currentCwd = resolveTerminalPath(cdTarget, {
        isLocal,
        cwd: currentCwd,
      });
      currentLineIdx = logical.endIdx;
    }
  }

  return currentCwd ? { cwd: currentCwd, lineIdx: currentLineIdx } : null;
}

/**
 * Scans backwards from a 0-indexed buffer line across unwrapped logical lines to find the
 * working directory in effect at `fromLineIdx`, combining prompt paths and `cd` commands.
 */
export function scanPromptCwdFromBuffer(
  buffer: Terminal["buffer"]["active"],
  fromLineIdx: number,
  isLocal: boolean,
  maxScanLines = MAX_CWD_PROMPT_SCAN_LINES
): string | null {
  return scanPromptCwdWithLineFromBuffer(buffer, fromLineIdx, isLocal, maxScanLines)?.cwd ?? null;
}

/** Resolves the live working directory for an active terminal tab (most recent of OSC 7/9 vs prompt/cd). */
export function resolveLiveTerminalCwd(
  tab: Pick<TerminalTabItem, "tabId" | "hostId" | "initialCwd">
): string | undefined {
  const isLocal = tab.hostId === LOCAL_HOST_ID;
  const term = getTerminalInstance(tab.tabId);
  const oscEntry = getTerminalOscCwd(tab.tabId);

  let promptMatch: ScannedPromptCwd | null = null;
  if (term && term.buffer.active.length > 0) {
    const activeRow = Math.min(
      term.buffer.active.length - 1,
      term.buffer.active.baseY + term.buffer.active.cursorY
    );
    promptMatch = scanPromptCwdWithLineFromBuffer(term.buffer.active, activeRow, isLocal);
  }

  if (promptMatch && oscEntry) {
    return oscEntry.bufferLine > promptMatch.lineIdx ? oscEntry.cwd : promptMatch.cwd;
  }
  if (promptMatch) return promptMatch.cwd;
  if (oscEntry) return oscEntry.cwd;
  const fallback = tab.initialCwd?.trim();
  return fallback || undefined;
}

export function decodeFileUrlToPath(rawUrl: string, isLocal: boolean): string | null {
  const trimmed = rawUrl.trim();
  if (!/^file:\/\//i.test(trimmed)) return null;
  const afterScheme = trimmed.slice(7);
  const slashIdx = afterScheme.indexOf("/");
  if (slashIdx < 0) return null;
  const host = afterScheme.slice(0, slashIdx);
  // Reject non-local remote UNC hosts like `file://attacker.com/share/x`.
  if (host && host.toLowerCase() !== "localhost") {
    return null;
  }
  const decoded = safeDecodeUriComponent(afterScheme.slice(slashIdx));
  if (!decoded || CONTROL_CHARS_RE.test(decoded)) return null;
  if (isLocal) {
    const win = normalizeWindowsDriveFromPosix(decoded);
    if (/^[A-Za-z]:/.test(win)) {
      return normalizeLocalPath(win);
    }
  }
  return normalizePosixPath(decoded);
}

export interface ResolveTerminalPathOpts {
  isLocal: boolean;
  cwd?: string | null;
  homeDir?: string | null;
  fallbackCwd?: string | null;
}

/**
 * Orders CWD candidates for resolving a clicked relative path:
 * nearest prompt/cd above the clicked line first (handles scrolled-back output from an earlier `cd`),
 * then live OSC 7/9 CWD (handles minimal prompts or post-prompt directory changes), then tab initial CWD.
 */
export function orderCwdCandidates(opts: {
  promptCwd?: string | null;
  oscCwd?: string | null;
  initialCwd?: string | null;
}): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [opts.promptCwd, opts.oscCwd, opts.initialCwd]) {
    const trimmed = raw?.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/** Resolves a detected terminal file/folder path against dynamic CWD and home directory. */
export function resolveTerminalPath(
  rawPath: string,
  opts: ResolveTerminalPathOpts
): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return trimmed;

  if (/^file:\/\//i.test(trimmed)) {
    const decoded = decodeFileUrlToPath(trimmed, opts.isLocal);
    if (decoded) return decoded;
  }

  const baseCwd =
    (opts.cwd && opts.cwd.trim()) ||
    (opts.fallbackCwd && opts.fallbackCwd.trim()) ||
    (opts.homeDir && opts.homeDir.trim()) ||
    "";

  if (opts.isLocal) {
    // Expand `~`, `~/...`, `~\...`
    if (trimmed === "~") {
      return opts.homeDir ? normalizeLocalPath(opts.homeDir) : "~";
    }
    if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
      if (opts.homeDir) {
        return normalizeLocalPath(`${opts.homeDir}\\${trimmed.slice(2)}`);
      }
      return trimmed;
    }

    // Absolute Windows path `C:\...` or `C:/...`
    if (/^[A-Za-z]:[\\/]/.test(trimmed) || /^[A-Za-z]:$/.test(trimmed)) {
      return normalizeLocalPath(trimmed);
    }

    // Git Bash / WSL mount path `/mnt/c/...`
    if (/^\/mnt\/[A-Za-z](?:\/|$)/.test(trimmed)) {
      return normalizeLocalPath(normalizeWindowsDriveFromPosix(trimmed));
    }

    // POSIX absolute path (e.g. inside WSL shell)
    if (trimmed.startsWith("/")) {
      return normalizePosixPath(trimmed);
    }

    // Relative local path
    if (baseCwd) {
      let resolvedBase = baseCwd;
      if (resolvedBase === "~" && opts.homeDir) {
        resolvedBase = opts.homeDir;
      } else if ((resolvedBase.startsWith("~/") || resolvedBase.startsWith("~\\")) && opts.homeDir) {
        resolvedBase = `${opts.homeDir}\\${resolvedBase.slice(2)}`;
      }
      if (/^[A-Za-z]:/.test(resolvedBase)) {
        return normalizeLocalPath(`${resolvedBase}\\${trimmed}`);
      }
      if (resolvedBase.startsWith("/")) {
        return normalizePosixPath(`${resolvedBase}/${trimmed}`);
      }
    }

    return trimmed.replace(/\//g, "\\");
  }

  // Remote SSH tab (POSIX / Windows-over-SFTP)
  if (trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    const rest = trimmed.length > 2 ? trimmed.slice(2).replace(/\\/g, "/") : "";
    if (opts.homeDir && opts.homeDir.startsWith("/")) {
      return normalizePosixPath(rest ? `${opts.homeDir}/${rest}` : opts.homeDir);
    }
    return rest ? normalizePosixPath(`~/${rest}`) : "~";
  }

  if (trimmed.startsWith("/")) {
    return normalizePosixPath(trimmed);
  }

  if (/^[A-Za-z]:[\\/]/.test(trimmed)) {
    return normalizePosixPath(`/${trimmed.replace(/\\/g, "/")}`);
  }

  if (baseCwd) {
    const cleanBase = baseCwd.replace(/\\/g, "/");
    if (cleanBase === "~" || cleanBase.startsWith("~/")) {
      if (opts.homeDir && opts.homeDir.startsWith("/")) {
        const expandedBase =
          cleanBase === "~" ? opts.homeDir : `${opts.homeDir}/${cleanBase.slice(2)}`;
        return normalizePosixPath(`${expandedBase}/${trimmed}`);
      }
      return normalizePosixPath(`${cleanBase}/${trimmed}`);
    }
    if (cleanBase.startsWith("/")) {
      return normalizePosixPath(`${cleanBase}/${trimmed}`);
    }
  }

  return normalizePosixPath(trimmed);
}
