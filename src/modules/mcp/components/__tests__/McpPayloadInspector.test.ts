import { describe, expect, it, vi } from "vitest";
import { buildMcpSplitDividerMenu } from "../../menus/mcpMenus";
import { formatRequestPayload } from "../McpPayloadInspector";

describe("formatRequestPayload", () => {
  it("returns raw payload in json mode or when invalid/empty", () => {
    const raw = '{"host":"prod","command":"ls\\npwd"}';
    expect(formatRequestPayload(raw, "json")).toBe(raw);
    expect(formatRequestPayload("", "formatted")).toBe("");
    expect(formatRequestPayload("not-json", "formatted")).toBe("not-json");
    expect(formatRequestPayload("{}", "formatted")).toBe("{}");
  });

  it("formats metadata headers and unescaped body blocks for ssh_exec and sftp_write_file", () => {
    const execRaw = JSON.stringify({
      host: "prod-1",
      cwd: "/opt/app",
      sudo: true,
      command: 'echo "hi"\ndocker ps',
      reason: "Check containers",
    });
    expect(formatRequestPayload(execRaw, "formatted")).toBe(
      [
        "host: prod-1",
        "cwd: /opt/app",
        "sudo: true",
        "reason: Check containers",
        "",
        "command:",
        'echo "hi"',
        "docker ps",
      ].join("\n")
    );

    const writeRaw = JSON.stringify({
      host: "prod-1",
      path: "/etc/app.env",
      content: "PORT=3000\nDEBUG=0",
      reason: "Update env",
    });
    expect(formatRequestPayload(writeRaw, "formatted")).toBe(
      [
        "host: prod-1",
        "path: /etc/app.env",
        "reason: Update env",
        "",
        "content:",
        "PORT=3000",
        "DEBUG=0",
      ].join("\n")
    );
  });

  it("formats flat scalar and array args cleanly", () => {
    const raw = JSON.stringify({
      alias: "web",
      port: 22,
      tags: ["prod", "eu"],
    });
    expect(formatRequestPayload(raw, "formatted")).toBe(
      'alias: web\nport: 22\ntags: ["prod","eu"]'
    );
  });
});

describe("buildMcpSplitDividerMenu", () => {
  const t = (key: string) => key;

  it("returns reset split action alone when toggle callback is omitted", () => {
    const onResetSplit = vi.fn();
    const items = buildMcpSplitDividerMenu({ t, onResetSplit });
    expect(items).toHaveLength(1);
    const resetItem = items[0];
    expect(resetItem.type).not.toBe("separator");
    if (resetItem.type !== "separator") {
      expect(resetItem.id).toBe("mcp-split-reset");
      expect(resetItem.label).toBe("ctx.reset_split");
      resetItem.onSelect?.();
      expect(onResetSplit).toHaveBeenCalledTimes(1);
    }
  });

  it("includes side-by-side toggle with state badge when onToggleSplit is provided", () => {
    const onResetSplit = vi.fn();
    const onToggleSplit = vi.fn();
    const items = buildMcpSplitDividerMenu({
      t,
      onResetSplit,
      splitSideBySide: true,
      onToggleSplit,
    });
    expect(items).toHaveLength(2);
    const toggleItem = items[1];
    expect(toggleItem.type).not.toBe("separator");
    if (toggleItem.type !== "separator") {
      expect(toggleItem.id).toBe("mcp-split-toggle");
      expect(toggleItem.label).toBe("mcp.console_toggle_split");
      expect(toggleItem.badge).toEqual({ text: "ctx.state_on", active: true });
      toggleItem.onSelect?.();
      expect(onToggleSplit).toHaveBeenCalledTimes(1);
    }
  });
});
