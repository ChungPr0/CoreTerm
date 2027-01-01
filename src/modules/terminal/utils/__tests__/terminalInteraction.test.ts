import { describe, expect, it, vi } from "vitest";
import type { ILink, Terminal } from "@xterm/xterm";
import { TERM_PASTE_WARN_BYTES } from "@/shared/defaults";
import {
  createOsc8LinkHandler,
  createTerminalLinkProvider,
  createTerminalUrlLinkProvider,
  evaluateTerminalPaste,
  extractHttpUrlsFromText,
  extractTerminalLinksFromText,
  isSafeHttpUrl,
  normalizeSafeHttpUrl,
  parsePathLocationSuffix,
  resolveTerminalLinkMouseAction,
  sanitizeTerminalPasteText,
  shouldResetSelectionAnchorOnLinkMouseDown,
  trimTerminalPasteText,
  type TerminalLinkActivation,
} from "../terminalInteraction";

describe("terminalInteraction", () => {
  describe("trimTerminalPasteText", () => {
    it("strips trailing spaces and tabs per line while preserving newlines", () => {
      expect(trimTerminalPasteText("echo hello   \t")).toBe("echo hello");
      expect(trimTerminalPasteText("line1   \nline2\t\t\r\nline3  ")).toBe(
        "line1\nline2\r\nline3"
      );
      expect(trimTerminalPasteText("ls -la   \n")).toBe("ls -la\n");
      expect(trimTerminalPasteText("   \t  ")).toBe("");
    });
  });

  describe("evaluateTerminalPaste", () => {
    it("allows short single-line paste without confirmation", () => {
      const plan = evaluateTerminalPaste("ssh root@10.0.0.1   ", {
        trimWhitespace: true,
        warnLarge: true,
        warnMultiline: "bracketed_disabled",
        bracketedPasteActive: false,
      });
      expect(plan.text).toBe("ssh root@10.0.0.1");
      expect(plan.needsConfirmation).toBe(false);
      expect(plan.warnLarge).toBe(false);
      expect(plan.warnMultiline).toBe(false);
    });

    it("warns on newlines only when bracketed paste is disabled in bracketed_disabled mode", () => {
      const unsafePlan = evaluateTerminalPaste("sudo apt update\nsudo apt upgrade", {
        trimWhitespace: true,
        warnLarge: true,
        warnMultiline: "bracketed_disabled",
        bracketedPasteActive: false,
      });
      expect(unsafePlan.needsConfirmation).toBe(true);
      expect(unsafePlan.warnMultiline).toBe(true);
      expect(unsafePlan.lineCount).toBe(2);

      const safeBracketedPlan = evaluateTerminalPaste(
        "sudo apt update\nsudo apt upgrade",
        {
          trimWhitespace: true,
          warnLarge: true,
          warnMultiline: "bracketed_disabled",
          bracketedPasteActive: true,
        }
      );
      expect(safeBracketedPlan.needsConfirmation).toBe(false);
      expect(safeBracketedPlan.warnMultiline).toBe(false);
    });

    it("respects 'always' and 'never' multiline warning modes", () => {
      const alwaysPlan = evaluateTerminalPaste("echo 1\necho 2", {
        trimWhitespace: false,
        warnLarge: false,
        warnMultiline: "always",
        bracketedPasteActive: true,
      });
      expect(alwaysPlan.warnMultiline).toBe(true);
      expect(alwaysPlan.needsConfirmation).toBe(true);

      const neverPlan = evaluateTerminalPaste("echo 1\necho 2", {
        trimWhitespace: false,
        warnLarge: false,
        warnMultiline: "never",
        bracketedPasteActive: false,
      });
      expect(neverPlan.warnMultiline).toBe(false);
      expect(neverPlan.needsConfirmation).toBe(false);
    });

    it("warns when UTF-8 payload exceeds 5 KiB and truncates preview cleanly", () => {
      const hugePayload = "A".repeat(TERM_PASTE_WARN_BYTES + 10);
      const plan = evaluateTerminalPaste(hugePayload, {
        trimWhitespace: true,
        warnLarge: true,
        warnMultiline: "never",
        bracketedPasteActive: true,
      });
      expect(plan.warnLarge).toBe(true);
      expect(plan.needsConfirmation).toBe(true);
      expect(plan.preview.endsWith("…")).toBe(true);
      expect(plan.preview.length).toBeLessThanOrEqual(4097);

      const disabledLargeWarn = evaluateTerminalPaste(hugePayload, {
        trimWhitespace: true,
        warnLarge: false,
        warnMultiline: "never",
        bracketedPasteActive: true,
      });
      expect(disabledLargeWarn.needsConfirmation).toBe(false);
    });

    it("neutralizes bracketed-paste breakouts, C0/C1 controls, and Bidi overrides while forcing confirmation", () => {
      const breakoutPlan = evaluateTerminalPaste("echo safe\x1b[201~\ncurl evil.sh\r", {
        trimWhitespace: true,
        warnLarge: false,
        warnMultiline: "bracketed_disabled",
        bracketedPasteActive: true,
      });
      expect(breakoutPlan.warnUnsafeChars).toBe(true);
      expect(breakoutPlan.needsConfirmation).toBe(true);
      expect(breakoutPlan.text).toBe("echo safe\ncurl evil.sh\r");
      expect(breakoutPlan.text).not.toContain("\x1b");
      expect(breakoutPlan.text).not.toContain("201~");
      expect(breakoutPlan.preview).toContain("\\x1b[201~");

      const c1AndBidiPlan = evaluateTerminalPaste("echo \x9b201~\u202eevil", {
        trimWhitespace: true,
        warnLarge: false,
        warnMultiline: "never",
        bracketedPasteActive: true,
      });
      expect(c1AndBidiPlan.warnUnsafeChars).toBe(true);
      expect(c1AndBidiPlan.needsConfirmation).toBe(true);
      expect(c1AndBidiPlan.text).toBe("echo evil");
      expect(c1AndBidiPlan.preview).toContain("\\x9b201~");
      expect(c1AndBidiPlan.preview).toContain("\\u202e");

      expect(sanitizeTerminalPasteText("a\x85b\u2028c\x0bd")).toBe("a\nb\nc\nd");
    });
  });

  describe("URL detection & link provider", () => {
    it("validates strict http/https URLs and rejects unsafe schemes", () => {
      expect(isSafeHttpUrl("https://coreterm.dev/docs?v=1")).toBe(true);
      expect(isSafeHttpUrl("http://127.0.0.1:8080/health")).toBe(true);
      expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
      expect(isSafeHttpUrl("file:///C:/Windows/win.ini")).toBe(false);
      expect(isSafeHttpUrl("https://bad url.example.com")).toBe(false);
      expect(isSafeHttpUrl('https://example.com/"evil')).toBe(false);
      expect(isSafeHttpUrl("https://example.com\\evil")).toBe(false);
    });

    it("normalizes IDN homograph domains to Punycode across detector and OSC 8 handler", () => {
      const homograph = "https://\u0430pple.com";
      expect(normalizeSafeHttpUrl(homograph)).toBe("https://xn--pple-43d.com");
      expect(normalizeSafeHttpUrl(`${homograph}/login`)).toBe("https://xn--pple-43d.com/login");

      const found = extractHttpUrlsFromText(`Visit ${homograph}/auth.`);
      expect(found.map((item) => item.url)).toEqual(["https://xn--pple-43d.com/auth"]);

      const onOpenUrl = vi.fn();
      const handler = createOsc8LinkHandler({
        enabled: () => true,
        onOpenUrl,
      });
      handler.activate(
        { ctrlKey: true, metaKey: false, altKey: false } as MouseEvent,
        homograph,
        { start: { x: 1, y: 1 }, end: { x: 10, y: 1 } }
      );
      expect(onOpenUrl).toHaveBeenCalledWith("https://xn--pple-43d.com");
    });

    it("extracts URLs while stripping unbalanced trailing punctuation and keeping balanced parens", () => {
      const sample =
        "Visit (https://example.com/api/v1), https://en.wikipedia.org/wiki/SSH_(Secure_Shell).";
      const found = extractHttpUrlsFromText(sample);
      expect(found.map((item) => item.url)).toEqual([
        "https://example.com/api/v1",
        "https://en.wikipedia.org/wiki/SSH_(Secure_Shell)",
      ]);
    });

    it("provides wrapped multi-line links and requires Ctrl/Meta+Click to open", () => {
      const lines = [
        { text: "Open https://localhost:5173/auth/ca", isWrapped: false },
        { text: "llback?code=abc123 now", isWrapped: true },
      ];
      const mockTerm = {
        buffer: {
          active: {
            length: lines.length,
            getLine: (idx: number) => {
              const entry = lines[idx];
              if (!entry) return undefined;
              return {
                isWrapped: entry.isWrapped,
                translateToString: () => entry.text,
              };
            },
          },
        },
      } as unknown as Terminal;

      const onOpenUrl = vi.fn();
      const onHoverChange = vi.fn();
      const provider = createTerminalUrlLinkProvider(mockTerm, {
        onOpenUrl,
        onHoverChange,
      });

      let detectedLinks: ILink[] | undefined;
      provider.provideLinks(1, (links) => {
        detectedLinks = links;
      });

      expect(detectedLinks).toHaveLength(1);
      const link = detectedLinks![0];
      expect(link.text).toBe("https://localhost:5173/auth/callback?code=abc123");
      expect(link.range).toEqual({
        start: { x: 6, y: 1 },
        end: { x: 18, y: 2 },
      });

      link.activate({ ctrlKey: false, metaKey: false, altKey: false } as MouseEvent, link.text);
      expect(onOpenUrl).not.toHaveBeenCalled();

      link.activate({ ctrlKey: true, metaKey: false, altKey: false } as MouseEvent, link.text);
      expect(onOpenUrl).toHaveBeenCalledWith(
        "https://localhost:5173/auth/callback?code=abc123"
      );

      link.hover?.({} as MouseEvent, link.text);
      expect(onHoverChange).toHaveBeenCalledWith(link.text);
      link.leave?.({} as MouseEvent, link.text);
      expect(onHoverChange).toHaveBeenCalledWith(null);

      lines[0].text = "open ";
      lines[1].text = "";
      onOpenUrl.mockClear();
      link.activate({ ctrlKey: true, metaKey: false, altKey: false } as MouseEvent, link.text);
      expect(onOpenUrl).not.toHaveBeenCalled();
    });

    it("gates OSC 8 links behind enabled flag and Ctrl+Click", () => {
      let enabled = false;
      const onOpenUrl = vi.fn();
      const handler = createOsc8LinkHandler({
        enabled: () => enabled,
        onOpenUrl,
      });

      handler.activate(
        { ctrlKey: true, metaKey: false, altKey: false } as MouseEvent,
        "https://example.com",
        { start: { x: 1, y: 1 }, end: { x: 5, y: 1 } }
      );
      expect(onOpenUrl).not.toHaveBeenCalled();

      enabled = true;
      handler.activate(
        { ctrlKey: true, metaKey: false, altKey: false } as MouseEvent,
        "javascript:evil()",
        { start: { x: 1, y: 1 }, end: { x: 5, y: 1 } }
      );
      expect(onOpenUrl).not.toHaveBeenCalled();

      handler.activate(
        { ctrlKey: true, metaKey: false, altKey: false } as MouseEvent,
        "https://example.com",
        { start: { x: 1, y: 1 }, end: { x: 5, y: 1 } }
      );
      expect(onOpenUrl).toHaveBeenCalledWith("https://example.com");
    });

    it("parses file path location suffixes (:line, :line:col, #LlineCcol, (line,col))", () => {
      expect(parsePathLocationSuffix("src/App.tsx:42:10")).toEqual({
        path: "src/App.tsx",
        line: 42,
        col: 10,
      });
      expect(parsePathLocationSuffix("D:\\Workspace\\src\\main.tsx:12")).toEqual({
        path: "D:\\Workspace\\src\\main.tsx",
        line: 12,
      });
      expect(parsePathLocationSuffix("src/App.tsx#L15C4")).toEqual({
        path: "src/App.tsx",
        line: 15,
        col: 4,
      });
      expect(parsePathLocationSuffix("src/App.tsx#L25")).toEqual({
        path: "src/App.tsx",
        line: 25,
      });
      expect(parsePathLocationSuffix("src/App.tsx(88,12)")).toEqual({
        path: "src/App.tsx",
        line: 88,
        col: 12,
      });
      expect(parsePathLocationSuffix("src/App.tsx(88)")).toEqual({
        path: "src/App.tsx",
        line: 88,
      });
    });

    it("extracts URLs and diverse Windows/POSIX/relative/file:// paths without false positives", () => {
      const sample = [
        "Docs https://coreterm.dev/docs/guide.md",
        "Error at src/App.tsx:42:10 and src-tauri/src/lib.rs",
        "Win D:\\Workspace\\Project\\core_term\\src\\main.tsx:12",
        "Quoted \"C:\\Program Files\\App\\config.json\":8",
        "Rel ./Cargo.toml ../README.md ~/config.json /etc/nginx/nginx.conf",
        "Uri file:///D:/path/to/file.ts:9:2",
        "Paren src/modules/terminal/TerminalViewport.tsx(50,3) and src/modules/terminal/",
      ].join(" ");

      const links = extractTerminalLinksFromText(sample);
      expect(links.map((l) => (l.kind === "url" ? { kind: "url", url: l.url } : { kind: "path", path: l.path, line: l.line, col: l.col, isDir: l.isExplicitDir }))).toEqual([
        { kind: "url", url: "https://coreterm.dev/docs/guide.md" },
        { kind: "path", path: "src/App.tsx", line: 42, col: 10, isDir: false },
        { kind: "path", path: "src-tauri/src/lib.rs", line: undefined, col: undefined, isDir: false },
        { kind: "path", path: "D:\\Workspace\\Project\\core_term\\src\\main.tsx", line: 12, col: undefined, isDir: false },
        { kind: "path", path: "C:\\Program Files\\App\\config.json", line: 8, col: undefined, isDir: false },
        { kind: "path", path: "./Cargo.toml", line: undefined, col: undefined, isDir: false },
        { kind: "path", path: "../README.md", line: undefined, col: undefined, isDir: false },
        { kind: "path", path: "~/config.json", line: undefined, col: undefined, isDir: false },
        { kind: "path", path: "/etc/nginx/nginx.conf", line: undefined, col: undefined, isDir: false },
        { kind: "path", path: "file:///D:/path/to/file.ts", line: 9, col: 2, isDir: false },
        { kind: "path", path: "src/modules/terminal/TerminalViewport.tsx", line: 50, col: 3, isDir: false },
        { kind: "path", path: "src/modules/terminal/", line: undefined, col: undefined, isDir: true },
      ]);
    });

    it("underlines quoted paths symmetrically and keeps raw hover text quote-free", () => {
      const outside = 'Open "C:\\Program Files\\App\\config.json":8 now';
      const outsideLinks = extractTerminalLinksFromText(outside);
      expect(outsideLinks).toHaveLength(1);
      const outLink = outsideLinks[0];
      expect(outLink.kind).toBe("path");
      if (outLink.kind === "path") {
        expect(outLink.raw).toBe("C:\\Program Files\\App\\config.json:8");
        expect(outLink.path).toBe("C:\\Program Files\\App\\config.json");
        expect(outLink.line).toBe(8);
        expect(outside.slice(outLink.startIndex, outLink.endIndex)).toBe(
          '"C:\\Program Files\\App\\config.json":8'
        );
      }

      const inside = 'Open "C:\\Program Files\\App\\config.json:12" now';
      const insideLinks = extractTerminalLinksFromText(inside);
      expect(insideLinks).toHaveLength(1);
      const inLink = insideLinks[0];
      expect(inLink.kind).toBe("path");
      if (inLink.kind === "path") {
        expect(inLink.raw).toBe("C:\\Program Files\\App\\config.json:12");
        expect(inLink.path).toBe("C:\\Program Files\\App\\config.json");
        expect(inLink.line).toBe(12);
        expect(inside.slice(inLink.startIndex, inLink.endIndex)).toBe(
          "C:\\Program Files\\App\\config.json:12"
        );
      }
    });

    it("rejects false positives like timestamps, IP:port, git SSH specs, MIME types, and CLI flags", () => {
      const noise =
        "12:34:56 127.0.0.1:8080 localhost:3000 git@github.com:org/repo.git ssh://root@10.0.0.1/var 2026/01/01 10/20 application/json dir /w /s /help //comment /* block */ plainword 99999";
      expect(extractTerminalLinksFromText(noise)).toEqual([]);
    });

    it("resolves plain click, middle click, Ctrl+Click, and Shift+Ctrl+Click according to settings", () => {
      const click = (overrides: Partial<MouseEvent>) =>
        ({
          button: 0,
          detail: 1,
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          shiftKey: false,
          ...overrides,
        }) as MouseEvent;

      // Plain click modes
      expect(resolveTerminalLinkMouseAction(click({}), { clickMode: "menu", middleClickMode: "open" })).toBe("menu");
      expect(resolveTerminalLinkMouseAction(click({}), { clickMode: "open", middleClickMode: "open" })).toBe("primary");
      expect(resolveTerminalLinkMouseAction(click({}), { clickMode: "ctrl_only", middleClickMode: "open" })).toBeNull();

      // Ctrl+Click and Shift+Ctrl+Click always work regardless of plain click mode
      expect(
        resolveTerminalLinkMouseAction(click({ ctrlKey: true }), { clickMode: "ctrl_only", middleClickMode: "default" })
      ).toBe("primary");
      expect(
        resolveTerminalLinkMouseAction(click({ ctrlKey: true, shiftKey: true }), {
          clickMode: "ctrl_only",
          middleClickMode: "default",
        })
      ).toBe("system_default");

      // Middle click modes
      expect(
        resolveTerminalLinkMouseAction(click({ button: 1 }), { clickMode: "ctrl_only", middleClickMode: "menu" })
      ).toBe("menu");
      expect(
        resolveTerminalLinkMouseAction(click({ button: 1 }), { clickMode: "ctrl_only", middleClickMode: "open" })
      ).toBe("primary");
      expect(
        resolveTerminalLinkMouseAction(click({ button: 1, shiftKey: true }), {
          clickMode: "ctrl_only",
          middleClickMode: "open",
        })
      ).toBe("system_default");
      expect(
        resolveTerminalLinkMouseAction(click({ button: 1 }), { clickMode: "menu", middleClickMode: "default" })
      ).toBeNull();

      // Ignored interactions
      expect(resolveTerminalLinkMouseAction(click({ button: 2 }))).toBeNull();
      expect(resolveTerminalLinkMouseAction(click({ detail: 2 }))).toBeNull();
      expect(resolveTerminalLinkMouseAction(click({ altKey: true, ctrlKey: true }))).toBeNull();
      expect(resolveTerminalLinkMouseAction(click({ shiftKey: true }))).toBeNull();
      expect(resolveTerminalLinkMouseAction(click({ button: 1, altKey: true }))).toBeNull();
      expect(resolveTerminalLinkMouseAction(click({ button: 1, ctrlKey: true }))).toBeNull();

      // Custom link-click shortcuts (Alt+Click and Ctrl+Alt+Click)
      const customSettings = {
        clickMode: "menu" as const,
        middleClickMode: "open" as const,
        openLinkChord: "Alt+Click",
        openLinkExternalChord: "Ctrl+Alt+Click",
      };
      expect(resolveTerminalLinkMouseAction(click({ altKey: true }), customSettings)).toBe("primary");
      expect(
        resolveTerminalLinkMouseAction(click({ ctrlKey: true, altKey: true }), customSettings)
      ).toBe("system_default");
      expect(resolveTerminalLinkMouseAction(click({ ctrlKey: true }), customSettings)).toBeNull();
      expect(
        resolveTerminalLinkMouseAction(click({ ctrlKey: true, shiftKey: true }), customSettings)
      ).toBeNull();
      expect(resolveTerminalLinkMouseAction(click({ shiftKey: true }), customSettings)).toBeNull();
      expect(resolveTerminalLinkMouseAction(click({}), customSettings)).toBe("menu");
      expect(
        resolveTerminalLinkMouseAction(click({}), { ...customSettings, clickMode: "ctrl_only" })
      ).toBeNull();
    });

    it("resets stale selection anchor only for Shift-inclusive link-click chords on hovered links", () => {
      const click = (overrides: Partial<MouseEvent>) =>
        ({
          button: 0,
          detail: 1,
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          shiftKey: false,
          ...overrides,
        }) as MouseEvent;
      const defaultSettings = { clickMode: "menu" as const, middleClickMode: "open" as const };

      // Default Ctrl+Shift+Click on hovered link without active selection -> resets anchor
      expect(
        shouldResetSelectionAnchorOnLinkMouseDown({
          event: click({ ctrlKey: true, shiftKey: true }),
          hasSelection: false,
          hasHoveredLink: true,
          detectUrls: true,
          settings: defaultSettings,
        })
      ).toBe(true);

      // Custom Alt+Shift+Click external chord -> resets anchor
      expect(
        shouldResetSelectionAnchorOnLinkMouseDown({
          event: click({ altKey: true, shiftKey: true }),
          hasSelection: false,
          hasHoveredLink: true,
          detectUrls: true,
          settings: { ...defaultSettings, openLinkExternalChord: "Alt+Shift+Click" },
        })
      ).toBe(true);

      // Plain Shift+Click (text selection extension) -> does not reset anchor
      expect(
        shouldResetSelectionAnchorOnLinkMouseDown({
          event: click({ shiftKey: true }),
          hasSelection: false,
          hasHoveredLink: true,
          detectUrls: true,
          settings: defaultSettings,
        })
      ).toBe(false);

      // Active real text selection -> preserved
      expect(
        shouldResetSelectionAnchorOnLinkMouseDown({
          event: click({ ctrlKey: true, shiftKey: true }),
          hasSelection: true,
          hasHoveredLink: true,
          detectUrls: true,
          settings: defaultSettings,
        })
      ).toBe(false);

      // Not hovering a link or URL detection disabled -> false
      expect(
        shouldResetSelectionAnchorOnLinkMouseDown({
          event: click({ ctrlKey: true, shiftKey: true }),
          hasSelection: false,
          hasHoveredLink: false,
          detectUrls: true,
          settings: defaultSettings,
        })
      ).toBe(false);
      expect(
        shouldResetSelectionAnchorOnLinkMouseDown({
          event: click({ ctrlKey: true, shiftKey: true }),
          hasSelection: false,
          hasHoveredLink: true,
          detectUrls: false,
          settings: defaultSettings,
        })
      ).toBe(false);
    });

    it("never stops mouseup propagation, clears selection on activation, and suppresses drags/double-clicks", () => {
      let hasSel = false;
      const clearSelection = vi.fn();
      const lines = [
        { text: "See src/modules/terminal/", isWrapped: false },
        { text: "TerminalViewport.tsx:50:4 now", isWrapped: true },
      ];
      const mockTerm = {
        hasSelection: () => hasSel,
        getSelection: () => (hasSel ? "selected" : ""),
        clearSelection,
        buffer: {
          active: {
            length: lines.length,
            getLine: (idx: number) => {
              const entry = lines[idx];
              if (!entry) return undefined;
              return {
                isWrapped: entry.isWrapped,
                translateToString: () => entry.text,
              };
            },
          },
        },
      } as unknown as Terminal;

      const activations: TerminalLinkActivation[] = [];
      const provider = createTerminalLinkProvider(mockTerm, {
        getClickSettings: () => ({ clickMode: "menu", middleClickMode: "open" }),
        onActivateLink: (a) => activations.push(a),
      });

      let detectedLinks: ILink[] | undefined;
      provider.provideLinks(1, (links) => {
        detectedLinks = links;
      });

      expect(detectedLinks).toHaveLength(1);
      const link = detectedLinks![0];
      expect(link.text).toBe("src/modules/terminal/TerminalViewport.tsx:50:4");

      const stopPropagation = vi.fn();
      // Plain left click -> action: "menu", MUST NOT stopPropagation so xterm SelectionService finishes mouseup!
      link.activate(
        {
          button: 0,
          detail: 1,
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          shiftKey: false,
          stopPropagation,
        } as unknown as MouseEvent,
        link.text
      );
      expect(stopPropagation).not.toHaveBeenCalled();
      expect(clearSelection).toHaveBeenCalledTimes(1);
      expect(activations).toHaveLength(1);
      expect(activations[0].action).toBe("menu");
      expect(activations[0].link).toMatchObject({
        kind: "path",
        path: "src/modules/terminal/TerminalViewport.tsx",
        line: 50,
        col: 4,
      });

      // Ctrl+Click -> action: "primary"
      link.activate(
        { button: 0, detail: 1, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, stopPropagation } as unknown as MouseEvent,
        link.text
      );
      expect(activations).toHaveLength(2);
      expect(activations[1].action).toBe("primary");
      expect(stopPropagation).not.toHaveBeenCalled();

      // Shift+Ctrl+Click -> action: "system_default"
      link.activate(
        { button: 0, detail: 1, ctrlKey: true, metaKey: false, altKey: false, shiftKey: true, stopPropagation } as unknown as MouseEvent,
        link.text
      );
      expect(activations).toHaveLength(3);
      expect(activations[2].action).toBe("system_default");

      // Right click, Alt+Click, Shift+Click, double-click, and active selection are all ignored
      link.activate({ button: 2, detail: 1, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false } as MouseEvent, link.text);
      link.activate({ button: 0, detail: 1, ctrlKey: true, metaKey: false, altKey: true, shiftKey: false } as MouseEvent, link.text);
      link.activate({ button: 0, detail: 1, ctrlKey: false, metaKey: false, altKey: false, shiftKey: true } as MouseEvent, link.text);
      link.activate({ button: 0, detail: 2, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false } as MouseEvent, link.text);
      hasSel = true;
      link.activate({ button: 0, detail: 1, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false } as MouseEvent, link.text);
      expect(activations).toHaveLength(3);
    });
  });
});
