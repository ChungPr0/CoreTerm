import { describe, expect, it } from "vitest";
import { fmtMode, fmtSize, fmtSpeed } from "@/shared/utils/formatters";
import {
  computeVisibleCrumbs,
  formatMiddlePathText,
  joinRemote,
  localCdCmd,
  localParent,
  middleTruncateSegment,
  normalizeEditorPathKey,
  normalizeLocalPath,
  normalizePosixPath,
  normPosix,
  pathBaseName,
  posixCdCmd,
  posixParent,
  splitLocalCrumbs,
  splitRemoteCrumbs,
  stringDisplayCols,
} from "@/shared/utils/path";

describe("formatters & path utils", () => {
  it("formats sizes, speeds and octal modes", () => {
    expect(fmtSize(0)).toBe("0 B");
    expect(fmtSize(1024)).toBe("1.0 KB");
    expect(fmtSize(-5)).toBe("-");
    expect(fmtSpeed(2048)).toBe("2.0 KB/s");
    expect(fmtSpeed(0)).toBe("");
    expect(fmtMode(0o100755)).toBe("0755");
  });

  it("normalizes and joins posix paths", () => {
    expect(normPosix("//var///log/")).toBe("/var/log");
    expect(normPosix("/")).toBe("/");
    expect(normPosix("")).toBe("");
    expect(normalizePosixPath("/var/www/../log/./nginx.conf")).toBe("/var/log/nginx.conf");
    expect(normalizePosixPath("~/projects/app/../api/")).toBe("~/projects/api");
    expect(normalizePosixPath("~/../..")).toBe("~");
    expect(normalizePosixPath("/../../etc")).toBe("/etc");
    expect(normalizePosixPath("a/b/../c")).toBe("a/c");
    expect(normalizeLocalPath("d:/Workspace/core_term/src/../README.md")).toBe(
      "D:\\Workspace\\core_term\\README.md"
    );
    expect(normalizeLocalPath("c:\\..\\..")).toBe("C:\\");
    expect(normalizeLocalPath("/home/user/../dev/app/")).toBe("/home/dev/app");
    expect(posixParent("/var/log")).toBe("/var");
    expect(posixParent("/var")).toBe("/");
    expect(joinRemote("/", "etc")).toBe("/etc");
    expect(joinRemote("/home/app/", ".env")).toBe("/home/app/.env");
  });

  it("resolves local parent paths on Windows and POSIX", () => {
    expect(localParent("C:\\")).toBe("C:\\");
    expect(localParent("C:\\Users\\demo")).toBe("C:\\Users");
    expect(localParent("C:\\Users")).toBe("C:\\");
    expect(localParent("/var/log")).toBe("/var");
  });

  it("splits remote and local breadcrumbs", () => {
    expect(splitRemoteCrumbs("/var/log")).toEqual([
      { label: "/", path: "/" },
      { label: "var", path: "/var" },
      { label: "log", path: "/var/log" },
    ]);
    expect(splitRemoteCrumbs("")).toEqual([]);
    expect(splitRemoteCrumbs("   ")).toEqual([]);
    expect(splitLocalCrumbs("")).toEqual([]);
    expect(splitLocalCrumbs("C:\\Users\\dev")).toEqual([
      { label: "C:\\", path: "C:\\" },
      { label: "Users", path: "C:\\Users" },
      { label: "dev", path: "C:\\Users\\dev" },
    ]);
  });

  it("handles Windows OpenSSH SFTP drive paths without leading slash crumbs", () => {
    expect(normPosix("/C:/Users/tienc/")).toBe("/C:/Users/tienc");
    expect(normPosix("/C:")).toBe("/C:/");
    expect(normPosix("C:\\Users\\tienc")).toBe("/C:/Users/tienc");
    expect(joinRemote("/C:/", "Users")).toBe("/C:/Users");
    expect(posixParent("/C:/Users/tienc")).toBe("/C:/Users");
    expect(posixParent("/C:/Users")).toBe("/C:/");
    expect(posixParent("/C:/")).toBe("/C:/");
    expect(splitRemoteCrumbs("/C:/Users/tienc")).toEqual([
      { label: "C:\\", path: "/C:/" },
      { label: "Users", path: "/C:/Users" },
      { label: "tienc", path: "/C:/Users/tienc" },
    ]);
    expect(posixCdCmd("/C:/Users/tienc")).toBe('cd "C:\\Users\\tienc"\r');
  });

  it("quotes posix cd command safely and blocks command substitution / control chars", () => {
    expect(posixCdCmd("/var/my 'dir'/")).toBe("cd -- '/var/my '\\''dir'\\'''\r");
    expect(posixCdCmd("/C:/tmp/$(id)")).toBe("cd 'C:\\tmp\\$(id)'\r");
    expect(posixCdCmd("/C:/tmp/`calc`")).toBe("cd 'C:\\tmp\\`calc`'\r");
    expect(posixCdCmd("/var/log/test\nrm -rf /")).toBe("cd -- '/var/log/testrm -rf '\r");
  });

  it("builds shell-aware localCdCmd for PowerShell, CMD, Git Bash, and WSL safely", () => {
    expect(localCdCmd("D:\\Work\\My 'App' [v1]", "powershell")).toBe(
      "Set-Location -LiteralPath 'D:\\Work\\My ''App'' [v1]'\r"
    );
    expect(localCdCmd("D:\\Work\\Project\r\nwhoami", "cmd")).toBe('cd /d "D:\\Work\\Projectwhoami"\r');
    expect(localCdCmd("D:\\Work\\my 'repo'", "git-bash")).toBe(
      "cd -- '/d/Work/my '\\''repo'\\'''\r"
    );
    expect(localCdCmd("C:\\Users\\dev", "wsl")).toBe("cd -- '/mnt/c/Users/dev'\r");
    expect(localCdCmd("   ")).toBe("");
    // Regression: Unicode quotes, Unicode line separators, cmd %VAR%, and custom shell fallback
    expect(localCdCmd("D:\\Work\\My \u2018App\u2019\u2028whoami", "powershell")).toBe(
      "Set-Location -LiteralPath 'D:\\Work\\My \u2018\u2018App\u2019\u2019whoami'\r"
    );
    expect(localCdCmd("D:\\Work\\%COMSPEC%\\app", "cmd")).toBe('cd /d "D:\\Work\\COMSPEC\\app"\r');
    expect(localCdCmd("/tmp/$(id)", "zsh")).toBe("cd -- '/tmp/$(id)'\r");
    expect(posixCdCmd("/C:/tmp/$(id)&calc")).toBe("");
    expect(posixCdCmd("/C:/tmp/$(id)\u2018x\u2019")).toBe("cd 'C:\\tmp\\$(id)\u2018\u2018x\u2019\u2019'\r");
  });

  it("normalizes editor path keys and extracts path basenames", () => {
    expect(pathBaseName("C:\\Users\\dev\\config.json")).toBe("config.json");
    expect(pathBaseName("/etc/nginx/nginx.conf")).toBe("nginx.conf");
    expect(normalizeEditorPathKey("local", "C:\\Users\\Dev\\App.tsx")).toBe(
      normalizeEditorPathKey("local", "c:/users/dev/app.tsx")
    );
    expect(normalizeEditorPathKey("remote", "//etc/nginx//nginx.conf")).toBe(
      "/etc/nginx/nginx.conf"
    );
  });

  it("handles edge cases in formatters", () => {
    expect(fmtSize(-100)).toBe("-");
    expect(fmtSize(Number.NaN)).toBe("-");
    expect(fmtSize(500)).toBe("500 B");
    expect(fmtSize(1024 * 1024)).toBe("1.0 MB");
    expect(fmtSize(1024 * 1024 * 1024)).toBe("1.0 GB");
    expect(fmtSize(1024 * 1024 * 1024 * 1024)).toBe("1.0 TB");

    expect(fmtSpeed(-50)).toBe("");
    expect(fmtSpeed(1024 * 1024 * 5)).toBe("5.0 MB/s");

    expect(fmtMode(0o644)).toBe("0644");
    expect(fmtMode(0o700)).toBe("0700");
    expect(fmtMode(0o777)).toBe("0777");
    expect(fmtMode(0)).toBe("0000");
  });

  it("handles boundary edge cases in posix and local path navigation", () => {
    expect(normPosix("   ")).toBe("");
    expect(posixParent("")).toBe("/");
    expect(posixParent("   ")).toBe("/");
    expect(localParent("")).toBe("/");
    expect(localParent("   ")).toBe("/");

    expect(posixParent("/a/b/c/d")).toBe("/a/b/c");
    expect(posixParent("/a")).toBe("/");
    expect(posixParent("/")).toBe("/");

    expect(localParent("D:")).toBe("D:\\");
    expect(localParent("D:/")).toBe("D:\\");
    expect(localParent("D:\\")).toBe("D:\\");
    expect(localParent("D:\\Project\\app")).toBe("D:\\Project");
    expect(localParent("D:\\Project")).toBe("D:\\");

    expect(joinRemote("", "file.txt")).toBe("file.txt");
    expect(joinRemote("/var/www", "sub/file.txt")).toBe("/var/www/sub/file.txt");
  });

  it("middle-truncates long filenames while preserving extensions and boundaries", () => {
    expect(middleTruncateSegment("config.json", 11)).toBe("config.json");
    expect(middleTruncateSegment("config.json", 20)).toBe("config.json");
    expect(middleTruncateSegment("abcdef", 0)).toBe("");
    expect(middleTruncateSegment("abcdef", 2)).toBe("ab");
    expect(middleTruncateSegment("abcdef", 3)).toBe("...");
    expect(middleTruncateSegment("abcdef", 4)).toBe("a...");

    const tsx = middleTruncateSegment("very_long_component_name.tsx", 16);
    expect(tsx.length).toBeLessThanOrEqual(16);
    expect(tsx).toContain("...");
    expect(tsx.startsWith("very")).toBe(true);
    expect(tsx.endsWith(".tsx")).toBe(true);
    expect(tsx).not.toContain("....");

    const compound = middleTruncateSegment("very_long_component_name.test.tsx", 22);
    expect(compound.length).toBeLessThanOrEqual(22);
    expect(compound).toContain("...");
    expect(compound.endsWith(".test.tsx")).toBe(true);
    expect(compound).not.toContain("....");

    const noExt = middleTruncateSegment("very_long_directory_without_ext", 14);
    expect(noExt.length).toBeLessThanOrEqual(14);
    expect(noExt).toContain("...");
    expect(noExt.startsWith("very")).toBe(true);
    expect(noExt.endsWith("_ext")).toBe(true);

    const dotfile = middleTruncateSegment(".gitignore_custom_long", 12);
    expect(dotfile.length).toBeLessThanOrEqual(12);
    expect(dotfile.startsWith(".git")).toBe(true);
    expect(dotfile).toContain("...");
  });

  it("computes responsive visible breadcrumbs for Windows and POSIX paths", () => {
    const winCrumbs = splitLocalCrumbs("D:\\Workspace\\Project\\core_term\\src\\shared");
    const widths = [30, 80, 60, 75, 32, 55];
    const sepW = 16;
    const ellipsisW = 24;

    // SSR / initial 0 width shows all crumbs without hiding
    expect(computeVisibleCrumbs(winCrumbs, widths, 0, sepW, ellipsisW)).toEqual({
      root: winCrumbs[0],
      hidden: [],
      tail: winCrumbs.slice(1),
      lastSegmentBudgetPx: null,
    });

    // Plenty of width fits all crumbs
    expect(computeVisibleCrumbs(winCrumbs, widths, 500, sepW, ellipsisW)).toEqual({
      root: winCrumbs[0],
      hidden: [],
      tail: winCrumbs.slice(1),
      lastSegmentBudgetPx: null,
    });

    // Medium width hides middle folders and keeps root + ... + trailing segments
    // root(30) + sep(16) + ...(24) + sep(16) + src(32) + sep(16) + shared(55) = 189
    const mid = computeVisibleCrumbs(winCrumbs, widths, 210, sepW, ellipsisW);
    expect(mid.root?.label).toBe("D:\\");
    expect(mid.hidden.map((c) => c.label)).toEqual(["Workspace", "Project", "core_term"]);
    expect(mid.tail.map((c) => c.label)).toEqual(["src", "shared"]);
    expect(mid.lastSegmentBudgetPx).toBeNull();

    // Ultra-narrow keeps root + ... + last and returns pixel budget for last segment
    // root(30) + sep(16) + ...(24) + sep(16) = 86; available=120 -> budget=34
    const narrow = computeVisibleCrumbs(winCrumbs, widths, 120, sepW, ellipsisW);
    expect(narrow.root?.label).toBe("D:\\");
    expect(narrow.hidden.map((c) => c.label)).toEqual([
      "Workspace",
      "Project",
      "core_term",
      "src",
    ]);
    expect(narrow.tail.map((c) => c.label)).toEqual(["shared"]);
    expect(narrow.lastSegmentBudgetPx).toBe(34);

    // Two-segment path never inserts a redundant ellipsis crumb when overflowing
    const twoCrumbs = splitLocalCrumbs("D:\\very_long_filename.json");
    const twoLayout = computeVisibleCrumbs(twoCrumbs, [30, 180], 110, sepW, ellipsisW);
    expect(twoLayout.root?.label).toBe("D:\\");
    expect(twoLayout.hidden).toEqual([]);
    expect(twoLayout.tail.map((c) => c.label)).toEqual(["very_long_filename.json"]);
    expect(twoLayout.lastSegmentBudgetPx).toBe(64);

    // POSIX root path hides middle segments cleanly
    // /(14) + sep(16) + ...(24) + sep(16) + app(30) + sep(16) + config.yaml(90) = 206
    const posixCrumbs = splitRemoteCrumbs("/var/www/html/app/config.yaml");
    const posixLayout = computeVisibleCrumbs(
      posixCrumbs,
      [14, 30, 35, 36, 30, 90],
      210,
      sepW,
      ellipsisW
    );
    expect(posixLayout.root?.label).toBe("/");
    expect(posixLayout.hidden.map((c) => c.label)).toEqual(["var", "www", "html"]);
    expect(posixLayout.tail.map((c) => c.label)).toEqual(["app", "config.yaml"]);
    expect(posixLayout.lastSegmentBudgetPx).toBeNull();
  });

  it("formats inline native-separator paths with middle truncation and optional suffix", () => {
    const winExe = "C:\\Program Files\\PowerShell\\7\\pwsh.exe";
    expect(formatMiddlePathText(winExe, 0, "-NoLogo")).toBe(`${winExe} -NoLogo`);
    expect(formatMiddlePathText(winExe, 80, "-NoLogo")).toBe(`${winExe} -NoLogo`);

    // Fits root + ... + trailing folder + basename + suffix using native backslash
    expect(formatMiddlePathText(winExe, 28, "-NoLogo")).toBe("C:\\...\\7\\pwsh.exe -NoLogo");

    // Tighter width drops intermediate folder but keeps basename + suffix
    expect(formatMiddlePathText(winExe, 23, "-NoLogo")).toBe("C:\\...\\pwsh.exe -NoLogo");

    // POSIX path keeps forward slash separator
    const posixConf = "/etc/nginx/sites-available/production.conf";
    expect(formatMiddlePathText(posixConf, 26)).toBe("/.../production.conf");

    // Ultra-narrow middle-truncates basename while preserving extension
    const tightPosix = formatMiddlePathText(
      "/etc/nginx/very_long_production_config.conf",
      22
    );
    expect(tightPosix.length).toBeLessThanOrEqual(22);
    expect(tightPosix.startsWith("/.../") ).toBe(true);
    expect(tightPosix.endsWith(".conf")).toBe(true);

    // 2-segment path omits redundant directory ellipsis and truncates basename
    const twoSeg = formatMiddlePathText("C:\\very_long_file_name.json", 18);
    expect(twoSeg.length).toBeLessThanOrEqual(18);
    expect(twoSeg.startsWith("C:\\")).toBe(true);
    expect(twoSeg.startsWith("C:\\...\\")).toBe(false);
    expect(twoSeg.endsWith(".json")).toBe(true);

    // Tight budget with long suffix stays <= maxChars and retains executable identity
    const tightWithSuffix = formatMiddlePathText(
      "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
      20,
      "-NoLogo -NoProfile -ExecutionPolicy Bypass"
    );
    expect(tightWithSuffix.length).toBeLessThanOrEqual(20);
    expect(tightWithSuffix.startsWith("C:\\...\\")).toBe(true);

    // Wide CJK filenames measure 2 display columns per ideograph so extension is never clipped
    const cjkPath = "D:\\项目工作区\\配置目录\\超长系统服务配置文件.json";
    const cjkFormatted = formatMiddlePathText(cjkPath, 24);
    expect(stringDisplayCols(cjkFormatted)).toBeLessThanOrEqual(24);
    expect(cjkFormatted.startsWith("D:\\...\\")).toBe(true);
    expect(cjkFormatted.endsWith(".json")).toBe(true);
  });
});
