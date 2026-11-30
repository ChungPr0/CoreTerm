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
