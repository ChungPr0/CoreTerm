import { describe, expect, it } from "vitest";
import {
  extractLogicalLines,
  type TerminalBufferLike,
} from "../terminalBufferRegistry";

function makeBuffer(rows: Array<{ text: string; wrapped?: boolean }>): TerminalBufferLike {
  return {
    length: rows.length,
    getLine: (y: number) => {
      const row = rows[y];
      if (!row) return undefined;
      return {
        isWrapped: Boolean(row.wrapped),
        translateToString: (trimRight?: boolean) =>
          trimRight ? row.text.trimEnd() : row.text,
      };
    },
  };
}

describe("terminalBufferRegistry", () => {
  it("joins soft-wrapped rows and trims trailing empty viewport lines", () => {
    const buf = makeBuffer([
      { text: "CONTAINER ID   IMAGE   STATUS    " },
      { text: "a1b2c3d4       nginx   Exited (1) " },
      { text: "2 minutes ago (config error)", wrapped: true },
      { text: "   " },
      { text: "" },
    ]);

    expect(extractLogicalLines(buf)).toEqual([
      "CONTAINER ID   IMAGE   STATUS",
      "a1b2c3d4       nginx   Exited (1)2 minutes ago (config error)",
    ]);
  });
});
