import { describe, expect, it } from "vitest";
import type { Terminal } from "@xterm/xterm";
import {
  registerTerminalInstance,
  setTerminalOscCwd,
  unregisterTerminalInstance,
} from "../terminalBufferRegistry";
import {
  extractCdCommandTarget,
  extractCwdFromPromptLine,
  orderCwdCandidates,
  parseOsc7Cwd,
  parseOsc9Cwd,
  resolveLiveTerminalCwd,
  resolveTerminalPath,
  scanPromptCwdFromBuffer,
  scanPromptCwdWithLineFromBuffer,
} from "../terminalCwd";

describe("terminalCwd", () => {
  describe("OSC 7 & OSC 9 CWD parsing", () => {
    it("parses OSC 7 file URIs for local Windows and remote POSIX tabs", () => {
      expect(parseOsc7Cwd("file:///C:/Users/Alice/My%20Project", true)).toBe(
        "C:\\Users\\Alice\\My Project"
      );
      expect(parseOsc7Cwd("file://DESKTOP-01/D:/Workspace/core_term", true)).toBe(
        "D:\\Workspace\\core_term"
      );
      expect(parseOsc7Cwd("file://prod-1/var/www/my%20app/", false)).toBe(
        "/var/www/my app"
      );
      expect(parseOsc7Cwd("http://example.com/foo", true)).toBeNull();
      expect(parseOsc7Cwd("file:///C:/bad\0path", true)).toBeNull();
    });

    it("parses OSC 9;9 ConEmu/Windows Terminal CWD and ignores other OSC 9 notifications", () => {
      expect(parseOsc9Cwd("9;D:\\Workspace\\core_term", true)).toBe(
        "D:\\Workspace\\core_term"
      );
      expect(parseOsc9Cwd('9;"C:\\Users\\Dev\\App"', true)).toBe(
        "C:\\Users\\Dev\\App"
      );
      expect(parseOsc9Cwd("9;/home/dev/project", false)).toBe("/home/dev/project");
      expect(parseOsc9Cwd("4;1;50", true)).toBeNull();
      expect(parseOsc9Cwd("1;Build finished", true)).toBeNull();
      expect(parseOsc9Cwd("9;", true)).toBeNull();
    });
  });

  describe("prompt line scanning", () => {
    it("extracts CWD from PowerShell, CMD, Git Bash, WSL, and SSH prompts", () => {
      expect(extractCwdFromPromptLine("PS D:\\Workspace\\core_term> git status", true)).toBe(
        "D:\\Workspace\\core_term"
      );
      expect(
        extractCwdFromPromptLine("(venv) PS C:\\Users\\Dev\\api> pytest", true)
      ).toBe("C:\\Users\\Dev\\api");
      expect(extractCwdFromPromptLine("C:\\Windows\\System32> dir", true)).toBe(
        "C:\\Windows\\System32"
      );
      expect(
        extractCwdFromPromptLine(
          "tienc@PC MINGW64 /d/Workspace/core_term (main)",
          true
        )
      ).toBe("D:\\Workspace\\core_term");
      expect(
        extractCwdFromPromptLine("root@prod-01:/etc/nginx# ls -la", false)
      ).toBe("/etc/nginx");
      expect(
        extractCwdFromPromptLine("ubuntu@web:~/services/api$ tail -f app.log", false)
      ).toBe("~/services/api");
      expect(
        extractCwdFromPromptLine("[deploy@web /var/log/nginx]$ ls", false)
      ).toBe("/var/log/nginx");
      expect(
        extractCwdFromPromptLine("dev@wsl:/mnt/c/Projects/app$ npm test", true)
      ).toBe("C:\\Projects\\app");
      expect(
        extractCwdFromPromptLine("D:\\Workspace\\core_term ❯", true)
      ).toBe("D:\\Workspace\\core_term");
      expect(
        extractCwdFromPromptLine("~/projects/app (main) ❯", false)
      ).toBe("~/projects/app");
      expect(extractCwdFromPromptLine("plain output line", true)).toBeNull();
    });

    it("unwraps multi-row wrapped PowerShell prompts and replays cd commands accurately", () => {
      const rows = [
        { text: "PS C:\\Users\\tienc> cd D:\\Workspace\\Project\\core_term", isWrapped: false },
        { text: "PS D:\\Workspace\\Project\\core_term\\src\\modules\\termi", isWrapped: false },
        { text: "nal> Write-Host \"./components/TerminalViewport.tsx:60\"", isWrapped: true },
        { text: "./components/TerminalViewport.tsx:60", isWrapped: false },
      ];
      const buffer = {
        length: rows.length,
        getLine: (idx: number) => {
          const r = rows[idx];
          if (!r) return undefined;
          return { isWrapped: r.isWrapped, translateToString: () => r.text };
        },
      } as unknown as Terminal["buffer"]["active"];

      expect(scanPromptCwdFromBuffer(buffer, 3, true)).toBe(
        "D:\\Workspace\\Project\\core_term\\src\\modules\\terminal"
      );

      // Replays chained & intermediate cd commands when prompt is minimal
      const cdRows = [
        { text: "PS C:\\Users\\tienc> cd D:\\Workspace\\core_term", isWrapped: false },
        { text: "cd src/modules/terminal", isWrapped: false },
        { text: "./components/TerminalViewport.tsx:60", isWrapped: false },
      ];
      const cdBuffer = {
        length: cdRows.length,
        getLine: (idx: number) => {
          const r = cdRows[idx];
          if (!r) return undefined;
          return { isWrapped: r.isWrapped, translateToString: () => r.text };
        },
      } as unknown as Terminal["buffer"]["active"];

      expect(scanPromptCwdFromBuffer(cdBuffer, 2, true)).toBe(
        "D:\\Workspace\\core_term\\src\\modules\\terminal"
      );

      // Clicking a relative path ON a standalone `cd ../repo-b` line resolves against the line's prompt, not itself
      const selfCdRows = [
        { text: "PS D:\\Workspace\\repo-a> cd ../repo-b", isWrapped: false },
      ];
      const selfCdBuffer = {
        length: selfCdRows.length,
        getLine: (idx: number) => {
          const r = selfCdRows[idx];
          if (!r) return undefined;
          return { isWrapped: r.isWrapped, translateToString: () => r.text };
        },
      } as unknown as Terminal["buffer"]["active"];
      expect(scanPromptCwdFromBuffer(selfCdBuffer, 0, true)).toBe("D:\\Workspace\\repo-a");

      expect(extractCdCommandTarget('PS C:\\> Set-Location -LiteralPath "D:\\My App"')).toBe(
        "D:\\My App"
      );
      expect(extractCdCommandTarget("user@host:~$ cd /var/log/nginx && ls")).toBe(
        "/var/log/nginx"
      );
      expect(
        extractCdCommandTarget(">> cd D:\\repo\\src\\modules\\terminal")
      ).toBe("D:\\repo\\src\\modules\\terminal");
      expect(extractCdCommandTarget("> cd /var/log/nginx")).toBe("/var/log/nginx");
    });

    it("strips PSReadLine continuation prompts (>> ) when replaying pasted multi-line PowerShell blocks", () => {
      const rows = [
        { text: "PS C:\\Users\\dev> cd D:\\repo", isWrapped: false },
        { text: ">> cd D:\\repo\\src\\modules\\terminal", isWrapped: false },
        { text: '>> Write-Host "./components/TerminalViewport.tsx:60"', isWrapped: false },
        { text: "./components/TerminalViewport.tsx:60", isWrapped: false },
      ];
      const buffer = {
        length: rows.length,
        getLine: (idx: number) => {
          const r = rows[idx];
          if (!r) return undefined;
          return { isWrapped: r.isWrapped, translateToString: () => r.text };
        },
      } as unknown as Terminal["buffer"]["active"];

      expect(scanPromptCwdFromBuffer(buffer, 2, true)).toBe(
        "D:\\repo\\src\\modules\\terminal"
      );
      expect(scanPromptCwdFromBuffer(buffer, 3, true)).toBe(
        "D:\\repo\\src\\modules\\terminal"
      );
    });

    it("scans backwards from the clicked buffer line to the nearest prompt", () => {
      const rows = [
        "PS D:\\Workspace\\old-dir> ls",
        "old.txt",
        "PS D:\\Workspace\\core_term> npx tsc",
        "src/App.tsx:42:10 - error TS2322",
      ];
      const buffer = {
        length: rows.length,
        getLine: (idx: number) =>
          rows[idx] !== undefined ? { translateToString: () => rows[idx] } : undefined,
      } as unknown as Terminal["buffer"]["active"];

      expect(scanPromptCwdFromBuffer(buffer, 3, true)).toBe("D:\\Workspace\\core_term");
      expect(scanPromptCwdFromBuffer(buffer, 1, true)).toBe("D:\\Workspace\\old-dir");
    });
  });

  describe("resolveTerminalPath", () => {
    it("resolves local relative, home, parent, and file:// paths", () => {
      expect(
        resolveTerminalPath("src/App.tsx", {
          isLocal: true,
          cwd: "D:\\Workspace\\core_term",
          homeDir: "C:\\Users\\Dev",
        })
      ).toBe("D:\\Workspace\\core_term\\src\\App.tsx");

      expect(
        resolveTerminalPath("../README.md", {
          isLocal: true,
          cwd: "D:\\Workspace\\core_term\\src",
          homeDir: "C:\\Users\\Dev",
        })
      ).toBe("D:\\Workspace\\core_term\\README.md");

      expect(
        resolveTerminalPath("~/config.json", {
          isLocal: true,
          cwd: "D:\\Workspace",
          homeDir: "C:\\Users\\Dev",
        })
      ).toBe("C:\\Users\\Dev\\config.json");

      expect(
        resolveTerminalPath("file:///D:/Workspace/src/main.tsx", {
          isLocal: true,
        })
      ).toBe("D:\\Workspace\\src\\main.tsx");
    });

    it("resolves remote SSH relative and home paths", () => {
      expect(
        resolveTerminalPath("./nginx.conf", {
          isLocal: false,
          cwd: "/etc/nginx",
        })
      ).toBe("/etc/nginx/nginx.conf");

      expect(
        resolveTerminalPath("../sites-enabled/default", {
          isLocal: false,
          cwd: "/etc/nginx/conf.d",
        })
      ).toBe("/etc/nginx/sites-enabled/default");

      expect(
        resolveTerminalPath("app/server.py", {
          isLocal: false,
          cwd: "~/projects",
        })
      ).toBe("~/projects/app/server.py");

      expect(
        resolveTerminalPath("~/config.json", {
          isLocal: false,
          cwd: "/var/log",
        })
      ).toBe("~/config.json");
    });
  });

  describe("orderCwdCandidates", () => {
    it("prioritizes promptCwd over oscCwd and initialCwd while deduplicating", () => {
      expect(
        orderCwdCandidates({
          promptCwd: "/repo-a",
          oscCwd: "/repo-b",
          initialCwd: "/home/dev",
        })
      ).toEqual(["/repo-a", "/repo-b", "/home/dev"]);

      expect(
        orderCwdCandidates({
          promptCwd: null,
          oscCwd: "/repo-b",
          initialCwd: "/repo-b",
        })
      ).toEqual(["/repo-b"]);

      expect(
        orderCwdCandidates({
          promptCwd: "  ",
          oscCwd: undefined,
          initialCwd: "D:\\Workspace",
        })
      ).toEqual(["D:\\Workspace"]);
    });
  });

  describe("resolveLiveTerminalCwd", () => {
    function makeMockTerminal(rows: string[], baseY = 0, cursorY = rows.length - 1): Terminal {
      return {
        buffer: {
          active: {
            baseY,
            cursorY,
            length: rows.length,
            getLine: (idx: number) =>
              rows[idx] !== undefined
                ? { isWrapped: false, translateToString: () => rows[idx] }
                : undefined,
          },
        },
      } as unknown as Terminal;
    }

    it("returns the most recent CWD between OSC 7/9 and prompt/cd buffer lines, with initialCwd fallback", () => {
      const localTerm = makeMockTerminal([
        "PS D:\\Workspace\\core_term> ls",
        "src",
        "PS D:\\Workspace\\core_term\\src> ",
      ]);
      registerTerminalInstance("tab-live-local", localTerm);
      try {
        // Older OSC entry at line 0 loses to newer prompt at line 2
        setTerminalOscCwd("tab-live-local", "D:\\Workspace\\old", 0);
        expect(
          scanPromptCwdWithLineFromBuffer(localTerm.buffer.active, 2, true)
        ).toEqual({
          cwd: "D:\\Workspace\\core_term\\src",
          lineIdx: 2,
        });
        expect(
          resolveLiveTerminalCwd({
            tabId: "tab-live-local",
            hostId: "local",
            initialCwd: "C:\\Users\\Dev",
          })
        ).toBe("D:\\Workspace\\core_term\\src");

        // Newer OSC entry at line 3 beats prompt at line 2
        setTerminalOscCwd("tab-live-local", "D:\\Workspace\\next-dir", 3);
        expect(
          resolveLiveTerminalCwd({
            tabId: "tab-live-local",
            hostId: "local",
            initialCwd: "C:\\Users\\Dev",
          })
        ).toBe("D:\\Workspace\\next-dir");
      } finally {
        unregisterTerminalInstance("tab-live-local", localTerm);
      }

      // Remote SSH tab with prompt CWD
      const sshTerm = makeMockTerminal([
        "deploy@prod:~$ cd /srv/app",
        "deploy@prod:/srv/app$ ",
      ]);
      registerTerminalInstance("tab-live-ssh", sshTerm);
      try {
        expect(
          resolveLiveTerminalCwd({
            tabId: "tab-live-ssh",
            hostId: "host-1",
            initialCwd: "/home/deploy",
          })
        ).toBe("/srv/app");
      } finally {
        unregisterTerminalInstance("tab-live-ssh", sshTerm);
      }

      // Unregistered tab falls back cleanly to tab.initialCwd
      expect(
        resolveLiveTerminalCwd({
          tabId: "tab-unmounted",
          hostId: "local",
          initialCwd: "D:\\Fallback",
        })
      ).toBe("D:\\Fallback");
      expect(
        resolveLiveTerminalCwd({
          tabId: "tab-unmounted",
          hostId: "local",
          initialCwd: "   ",
        })
      ).toBeUndefined();
    });
  });
});
