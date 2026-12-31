import { describe, expect, it } from "vitest";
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
