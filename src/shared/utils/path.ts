function parseWinSftpPath(raw: string): { drive: string; rest: string[] } | null {
  const m = raw.trim().match(/^\/?([a-zA-Z]:)(?:$|([\\/].*)$)/);
  if (!m) return null;
  const drive = m[1];
  const rest = (m[2] ?? "").split(/[\\/]+/).filter(Boolean);
  return { drive, rest };
}

export function normPosix(raw: string): string {
  const win = parseWinSftpPath(raw);
  if (win) {
    return win.rest.length === 0 ? `/${win.drive}/` : `/${win.drive}/${win.rest.join("/")}`;
  }
  const s = raw.trim().replace(/\/+/g, "/");
  if (!s) return "";
  if (s === "/") return "/";
  return s.length > 1 && s.endsWith("/") ? s.slice(0, -1) : s;
}

/** Lexically resolves `.` and `..` segments in POSIX or `~`-prefixed paths. */
export function normalizePosixPath(rawPath: string): string {
  const unified = rawPath.trim().replace(/\\/g, "/");
  if (!unified) return "";
  if (unified === "~") return "~";
  const isTilde = unified.startsWith("~/");
  const isAbs = unified.startsWith("/");
  const body = isTilde ? unified.slice(2) : unified;
  const stack: string[] = [];
  for (const seg of body.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") {
        stack.pop();
      } else if (!isAbs && !isTilde) {
        stack.push("..");
      }
    } else {
      stack.push(seg);
    }
  }
  if (isTilde) {
    return stack.length === 0 ? "~" : `~/${stack.join("/")}`;
  }
  if (isAbs) {
    return normPosix(stack.length === 0 ? "/" : `/${stack.join("/")}`);
  }
  return stack.join("/") || ".";
}

/** Lexically resolves `.` and `..` segments in local Windows drive or POSIX paths. */
export function normalizeLocalPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  const unified = trimmed.replace(/\//g, "\\");
  const driveMatch = unified.match(/^([A-Za-z]:)(?:\\(.*))?$/);
  if (driveMatch) {
    const drive = driveMatch[1].toUpperCase();
    const rest = driveMatch[2] ?? "";
    const stack: string[] = [];
    for (const seg of rest.split("\\")) {
      if (!seg || seg === ".") continue;
      if (seg === "..") {
        stack.pop();
      } else {
        stack.push(seg);
      }
    }
    return stack.length === 0 ? `${drive}\\` : `${drive}\\${stack.join("\\")}`;
  }

  if (trimmed.startsWith("/")) {
    return normalizePosixPath(trimmed);
  }
  return unified;
}

export function posixParent(raw: string): string {
  const win = parseWinSftpPath(raw);
  if (win) {
    if (win.rest.length <= 1) return `/${win.drive}/`;
    return `/${win.drive}/${win.rest.slice(0, -1).join("/")}`;
  }
  const path = normPosix(raw);
  if (!path || path === "/") return "/";
  const idx = path.lastIndexOf("/");
  return idx <= 0 ? "/" : path.slice(0, idx);
}

export function localParent(raw: string): string {
  const trimmed = raw.trim();
  if (/^[a-zA-Z]:[\\/]?$/.test(trimmed)) return `${trimmed.slice(0, 2)}\\`;
  const clean = trimmed.replace(/[\\/]+$/, "");
  if (!clean) return "/";
  const sepIdx = Math.max(clean.lastIndexOf("\\"), clean.lastIndexOf("/"));
  if (sepIdx < 0) return trimmed;
  if (sepIdx === 0) return "/";
  const parent = clean.slice(0, sepIdx);
  return /^[a-zA-Z]:$/.test(parent) ? `${parent}\\` : parent;
}

export function joinRemote(dir: string, name: string): string {
  const base = normPosix(dir);
  if (!base) return name;
  return base.endsWith("/") ? `${base}${name}` : `${base}/${name}`;
}

export function pathBaseName(raw: string): string {
  const clean = raw.trim().replace(/[\\/]+$/, "");
  if (!clean) return raw.trim();
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? clean;
}

export function normalizeEditorPathKey(kind: "local" | "remote", rawPath: string): string {
  if (kind === "remote") {
    return normPosix(rawPath);
  }
  const normalized = rawPath.trim().replace(/\\/g, "/").replace(/\/+/g, "/");
  const stripped =
    normalized.length > 1 && normalized.endsWith("/") ? normalized.slice(0, -1) : normalized;
  return stripped.toLowerCase();
}

export interface PathCrumb {
  label: string;
  path: string;
}

export function splitRemoteCrumbs(raw: string): PathCrumb[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const win = parseWinSftpPath(trimmed);
  if (win) {
    const rootPath = `/${win.drive}/`;
    const crumbs: PathCrumb[] = [{ label: `${win.drive}\\`, path: rootPath }];
    let acc = `/${win.drive}`;
    for (const part of win.rest) {
      acc += `/${part}`;
      crumbs.push({ label: part, path: acc });
    }
    return crumbs;
  }

  const path = normPosix(trimmed);
  if (!path) return [];
  const crumbs: PathCrumb[] = [{ label: "/", path: "/" }];
  if (path === "/") return crumbs;
  let acc = "";
  for (const part of path.slice(1).split("/")) {
    if (!part) continue;
    acc += `/${part}`;
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}

export function splitLocalCrumbs(raw: string): PathCrumb[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const winDrive = trimmed.match(/^([a-zA-Z]:)(?:[\\/](.*))?$/);
  if (winDrive) {
    const drive = `${winDrive[1]}\\`;
    const crumbs: PathCrumb[] = [{ label: drive, path: drive }];
    const rest = (winDrive[2] ?? "").split(/[\\/]+/).filter(Boolean);
    let acc = drive;
    for (const part of rest) {
      acc = acc.endsWith("\\") ? `${acc}${part}` : `${acc}\\${part}`;
      crumbs.push({ label: part, path: acc });
    }
    return crumbs;
  }
  return splitRemoteCrumbs(trimmed);
}

export function posixCdCmd(remotePath: string): string {
  // Strip ASCII control characters and Unicode line separators to prevent multi-line command injection.
  const sanitized = remotePath.replace(/[\x00-\x1f\x7f\u0085\u2028\u2029]+/g, "");
  const win = parseWinSftpPath(sanitized);
  if (win) {
    const winPath = `${win.drive}\\${win.rest.join("\\")}`.replace(/["\u201c-\u201e%]/g, "");
    // If shell expansion characters ($ or `) appear, single-quote to prevent command substitution.
    if (/[$`]/.test(winPath)) {
      if (/[&|<>^]/.test(winPath)) return "";
      return `cd '${winPath.replace(/['\u2018-\u201b]/g, "$&$&")}'\r`;
    }
    return `cd "${winPath}"\r`;
  }
  return `cd -- '${normPosix(sanitized).replace(/'/g, `'\\''`)}'\r`;
}

export function localCdCmd(localPath: string, shellKind?: string): string {
  const clean = localPath.replace(/[\x00-\x1f\x7f\u0085\u2028\u2029]+/g, "").trim();
  if (!clean) return "";
  if (shellKind === "cmd") {
    return `cd /d "${clean.replace(/["\u201c-\u201e%]/g, "")}"\r`;
  }
  if (shellKind === "git-bash" || shellKind === "wsl") {
    const win = parseWinSftpPath(clean);
    const posixPath = win
      ? `${shellKind === "wsl" ? "/mnt" : ""}/${win.drive[0].toLowerCase()}${win.rest.length > 0 ? `/${win.rest.join("/")}` : ""}`
      : normPosix(clean);
    return `cd -- '${posixPath.replace(/'/g, `'\\''`)}'\r`;
  }
  if (shellKind === "powershell" || shellKind === "pwsh" || !shellKind) {
    return `Set-Location -LiteralPath '${clean.replace(/['\u2018-\u201b]/g, "$&$&")}'\r`;
  }
  return `cd -- '${clean.replace(/'/g, `'\\''`)}'\r`;
}

export interface VisibleCrumbsLayout {
  root: PathCrumb | null;
  hidden: PathCrumb[];
  tail: PathCrumb[];
  lastSegmentBudgetPx: number | null;
}

function charDisplayCols(cp: number): number {
  return (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe6f) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
    ? 2
    : 1;
}

export function stringDisplayCols(text: string): number {
  let cols = 0;
  for (const ch of text) {
    cols += charDisplayCols(ch.codePointAt(0)!);
  }
  return cols;
}

function sliceStartCols(text: string, maxCols: number): string {
  if (maxCols <= 0) return "";
  let used = 0;
  let idx = 0;
  for (const ch of text) {
    const w = charDisplayCols(ch.codePointAt(0)!);
    if (used + w > maxCols) break;
    used += w;
    idx += ch.length;
  }
  return text.slice(0, idx);
}

function sliceEndCols(text: string, maxCols: number): string {
  if (maxCols <= 0) return "";
  const chars = Array.from(text);
  let used = 0;
  let start = chars.length;
  for (let i = chars.length - 1; i >= 0; i--) {
    const w = charDisplayCols(chars[i].codePointAt(0)!);
    if (used + w > maxCols) break;
    used += w;
    start = i;
  }
  return chars.slice(start).join("");
}

export function middleTruncateSegment(label: string, maxChars: number): string {
  const limit = Math.floor(maxChars);
  if (limit <= 0) return "";
  if (stringDisplayCols(label) <= limit) return label;
  if (limit <= 3) return limit === 3 ? "..." : sliceStartCols(label, limit);

  const budget = limit - 3;
  if (budget === 1) {
    const head = sliceStartCols(label, 1);
    return head ? `${head}...` : "...";
  }

  const lastDot = label.lastIndexOf(".");
  if (lastDot > 0 && lastDot < label.length - 1) {
    const prevDot = label.lastIndexOf(".", lastDot - 1);
    const compoundCols = prevDot > 0 ? stringDisplayCols(label.slice(prevDot)) : Infinity;
    const midCols = prevDot > 0 ? stringDisplayCols(label.slice(prevDot, lastDot)) : Infinity;
    const extStart =
      prevDot > 0 && midCols <= 6 && compoundCols <= 12 && compoundCols < budget
        ? prevDot
        : lastDot;
    const extCols = stringDisplayCols(label.slice(extStart));
    if (extCols < budget) {
      // Keep 1 col before the extension dot when room permits to avoid "....ext".
      const minTail = extCols + 2 <= budget ? extCols + 1 : extCols;
      const tailBudget = Math.min(
        budget - 1,
        Math.max(minTail, Math.min(10, Math.floor(budget * 0.4)))
      );
      const tail = sliceEndCols(label, tailBudget);
      const tailCols = stringDisplayCols(tail);
      const head = sliceStartCols(label, budget - tailCols);
      return `${head}...${tail}`;
    }
  }

  const tailBudget = Math.max(1, Math.min(10, Math.floor(budget * 0.4)));
  const tail = sliceEndCols(label, tailBudget);
  const tailCols = stringDisplayCols(tail);
  const head = sliceStartCols(label, budget - tailCols);
  return `${head}...${tail}`;
}

export function computeVisibleCrumbs(
  crumbs: PathCrumb[],
  segmentWidths: number[],
  availableWidth: number,
  sepWidth: number,
  ellipsisWidth: number
): VisibleCrumbsLayout {
  if (crumbs.length === 0) {
    return { root: null, hidden: [], tail: [], lastSegmentBudgetPx: null };
  }
  if (crumbs.length === 1) {
    const fits =
      availableWidth <= 0 ||
      segmentWidths.length < 1 ||
      segmentWidths[0] <= availableWidth;
    return {
      root: crumbs[0],
      hidden: [],
      tail: [],
      lastSegmentBudgetPx: fits ? null : Math.max(0, availableWidth),
    };
  }
  if (availableWidth <= 0 || segmentWidths.length !== crumbs.length) {
    return {
      root: crumbs[0],
      hidden: [],
      tail: crumbs.slice(1),
      lastSegmentBudgetPx: null,
    };
  }

  let totalWidth = (crumbs.length - 1) * sepWidth;
  for (let i = 0; i < segmentWidths.length; i++) {
    totalWidth += segmentWidths[i];
  }
  if (totalWidth <= availableWidth) {
    return {
      root: crumbs[0],
      hidden: [],
      tail: crumbs.slice(1),
      lastSegmentBudgetPx: null,
    };
  }

  if (crumbs.length === 2) {
    return {
      root: crumbs[0],
      hidden: [],
      tail: [crumbs[1]],
      lastSegmentBudgetPx: Math.max(0, availableWidth - segmentWidths[0] - sepWidth),
    };
  }

  const lastIdx = crumbs.length - 1;
  const baseUsed = segmentWidths[0] + sepWidth + ellipsisWidth;
  const usedWithLast = baseUsed + sepWidth + segmentWidths[lastIdx];
  if (usedWithLast > availableWidth) {
    return {
      root: crumbs[0],
      hidden: crumbs.slice(1, lastIdx),
      tail: [crumbs[lastIdx]],
      lastSegmentBudgetPx: Math.max(0, availableWidth - baseUsed - sepWidth),
    };
  }

  let used = usedWithLast;
  let tailStart = lastIdx;
  for (let i = lastIdx - 1; i >= 2; i--) {
    const nextCost = sepWidth + segmentWidths[i];
    if (used + nextCost <= availableWidth) {
      used += nextCost;
      tailStart = i;
    } else {
      break;
    }
  }

  return {
    root: crumbs[0],
    hidden: crumbs.slice(1, tailStart),
    tail: crumbs.slice(tailStart),
    lastSegmentBudgetPx: null,
  };
}

function splitPathForInlineFormat(rawPath: string): {
  rootPrefix: string;
  sep: "\\" | "/";
  segments: string[];
} {
  const winDrive = rawPath.match(/^([a-zA-Z]:)(?:([\\/])(.*))?$/);
  if (winDrive) {
    const sep: "\\" | "/" = rawPath.includes("\\") ? "\\" : "/";
    const segments = (winDrive[3] ?? "").split(/[\\/]+/).filter(Boolean);
    return { rootPrefix: `${winDrive[1]}${sep}`, sep, segments };
  }
  if (rawPath.startsWith("\\\\")) {
    const parts = rawPath.slice(2).split(/[\\/]+/).filter(Boolean);
    if (parts.length >= 2) {
      return {
        rootPrefix: `\\\\${parts[0]}\\${parts[1]}\\`,
        sep: "\\",
        segments: parts.slice(2),
      };
    }
    return { rootPrefix: "\\\\", sep: "\\", segments: parts };
  }
  if (rawPath.startsWith("~/")) {
    return {
      rootPrefix: "~/",
      sep: "/",
      segments: rawPath.slice(2).split(/\/+/).filter(Boolean),
    };
  }
  if (rawPath.startsWith("/")) {
    return {
      rootPrefix: "/",
      sep: "/",
      segments: rawPath.slice(1).split(/\/+/).filter(Boolean),
    };
  }
  const sep: "\\" | "/" =
    rawPath.includes("\\") && !rawPath.includes("/") ? "\\" : "/";
  const parts = rawPath.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 1) {
    return { rootPrefix: "", sep, segments: parts };
  }
  return { rootPrefix: `${parts[0]}${sep}`, sep, segments: parts.slice(1) };
}

function fitBaseWithSuffix(
  prefix: string,
  base: string,
  trimmedSuffix: string,
  maxChars: number
): string {
  const prefixCols = stringDisplayCols(prefix);
  const suffixPart = trimmedSuffix ? ` ${trimmedSuffix}` : "";
  const suffixCols = stringDisplayCols(suffixPart);
  const availForBase = maxChars - prefixCols - suffixCols;
  if (availForBase >= 4) {
    return `${prefix}${middleTruncateSegment(base, availForBase)}${suffixPart}`;
  }
  const rem = maxChars - prefixCols;
  if (trimmedSuffix && rem >= 9) {
    const suffixBudget = Math.min(
      stringDisplayCols(trimmedSuffix),
      Math.max(4, Math.floor(rem * 0.35))
    );
    const truncSuffix = middleTruncateSegment(trimmedSuffix, suffixBudget);
    const baseBudget = rem - stringDisplayCols(truncSuffix) - 1;
    return `${prefix}${middleTruncateSegment(base, baseBudget)} ${truncSuffix}`;
  }
  if (rem >= 4) {
    return `${prefix}${middleTruncateSegment(base, rem)}`;
  }
  return middleTruncateSegment(base, maxChars);
}

export function formatMiddlePathText(
  rawPath: string,
  maxChars: number,
  suffix?: string
): string {
  const trimmedPath = rawPath.trim();
  const trimmedSuffix = suffix?.trim() ?? "";
  const full = trimmedSuffix
    ? trimmedPath
      ? `${trimmedPath} ${trimmedSuffix}`
      : trimmedSuffix
    : trimmedPath;

  const limit = Math.floor(maxChars);
  if (!full || limit <= 0 || stringDisplayCols(full) <= limit) return full;
  if (!trimmedPath) return middleTruncateSegment(trimmedSuffix, limit);

  const { rootPrefix, sep, segments } = splitPathForInlineFormat(trimmedPath);
  if (segments.length === 0) {
    return middleTruncateSegment(full, limit);
  }
  if (segments.length === 1) {
    return fitBaseWithSuffix(rootPrefix, segments[0], trimmedSuffix, limit);
  }

  const last = segments[segments.length - 1];
  const suffixPart = trimmedSuffix ? ` ${trimmedSuffix}` : "";
  const ellipsisPrefix = `${rootPrefix}...${sep}`;
  let currentCols =
    stringDisplayCols(ellipsisPrefix) +
    stringDisplayCols(last) +
    stringDisplayCols(suffixPart);

  if (currentCols > limit) {
    return fitBaseWithSuffix(ellipsisPrefix, last, trimmedSuffix, limit);
  }

  const tailParts = [last];
  for (let i = segments.length - 2; i >= 1; i--) {
    const addCols = stringDisplayCols(segments[i]) + sep.length;
    if (currentCols + addCols <= limit) {
      tailParts.unshift(segments[i]);
      currentCols += addCols;
    } else {
      break;
    }
  }
  return `${ellipsisPrefix}${tailParts.join(sep)}${suffixPart}`;
}
