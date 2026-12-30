import { describe, expect, it } from "vitest";
import {
  parseInlineTokens,
  parseReleaseNoteBlocks,
  stripDownloadsSection,
} from "../utils/releaseNotes";

describe("releaseNotes parser", () => {
  it("strips the Downloads section while keeping changelog content", () => {
    const raw = [
      "### Features",
      "- **mcp**: add stdio auto-wake",
      "",
      "### Downloads (Windows x64)",
      "- **Portable**: `CoreTerm_x64_portable.exe`",
      "- **Installer (NSIS)**: `CoreTerm_*_x64-setup.exe`",
      "",
      "**Full Changelog**: https://github.com/ChungPr0/CoreTerm/compare/v0.7.0...v0.7.8",
    ].join("\n");

    const cleaned = stripDownloadsSection(raw);
    expect(cleaned).not.toContain("Downloads");
    expect(cleaned).not.toContain("CoreTerm_x64_portable.exe");
    expect(cleaned).toContain("### Features");
    expect(cleaned).toContain("Full Changelog");
  });

  it("parses headings, bullet lists, and paragraphs", () => {
    const raw = [
      "### Fixes",
      "- **ssh**: capture exit status",
      "- **askpass**: flush pipe buffers",
      "",
      "**Full Changelog**: https://github.com/ChungPr0/CoreTerm/compare/v0.7.0...v0.7.8",
    ].join("\n");

    expect(parseReleaseNoteBlocks(raw)).toEqual([
      { type: "heading", text: "Fixes" },
      {
        type: "list",
        items: ["**ssh**: capture exit status", "**askpass**: flush pipe buffers"],
      },
      {
        type: "paragraph",
        text: "**Full Changelog**: https://github.com/ChungPr0/CoreTerm/compare/v0.7.0...v0.7.8",
      },
    ]);
  });

  it("parses bold, inline code, markdown links, and bare URLs", () => {
    const tokens = parseInlineTokens(
      "**Full Changelog**: `v0.7.8` see [compare](https://example.com/a) and https://example.com/b."
    );

    expect(tokens).toEqual([
      { type: "bold", text: "Full Changelog" },
      { type: "text", text: ": " },
      { type: "code", text: "v0.7.8" },
      { type: "text", text: " see " },
      { type: "link", label: "compare", url: "https://example.com/a" },
      { type: "text", text: " and " },
      { type: "link", label: "https://example.com/b", url: "https://example.com/b" },
      { type: "text", text: "." },
    ]);
  });
});
