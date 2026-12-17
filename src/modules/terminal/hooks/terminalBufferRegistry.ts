import type { Terminal } from "@xterm/xterm";

export interface TerminalBufferLineLike {
  isWrapped: boolean;
  translateToString(trimRight?: boolean): string;
}

export interface TerminalBufferLike {
  length: number;
  getLine(y: number): TerminalBufferLineLike | undefined;
}

export interface ReadTerminalOutputOptions {
  tailLines?: number;
  grep?: string;
}

export interface TerminalRenderedOutput {
  selected_text: string;
  lines: string[];
  total_lines: number;
}

const registry = new Map<string, Terminal>();

export function registerTerminalInstance(tabId: string, term: Terminal): void {
  registry.set(tabId, term);
}

export function unregisterTerminalInstance(tabId: string, term: Terminal): void {
  if (registry.get(tabId) === term) {
    registry.delete(tabId);
  }
}

export function hasTerminalSelection(tabId: string): boolean {
  const term = registry.get(tabId);
  return Boolean(term && term.hasSelection());
}

/** Joins soft-wrapped xterm rows into logical lines and strips trailing empty viewport rows. */
export function extractLogicalLines(buffer: TerminalBufferLike): string[] {
  const logical: string[] = [];
  for (let y = 0; y < buffer.length; y++) {
    const line = buffer.getLine(y);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && logical.length > 0) {
      logical[logical.length - 1] += text;
    } else {
      logical.push(text);
    }
  }
  while (logical.length > 0 && logical[logical.length - 1].trim() === "") {
    logical.pop();
  }
  return logical;
}

export function readTerminalRenderedOutput(
  tabId: string,
  opts?: ReadTerminalOutputOptions
): TerminalRenderedOutput | null {
  const term = registry.get(tabId);
  if (!term) return null;

  const selected_text = term.hasSelection() ? term.getSelection() : "";
  let logical = extractLogicalLines(term.buffer.active);
  const total_lines = logical.length;

  const grep = opts?.grep?.trim().toLowerCase();
  if (grep) {
    logical = logical.filter((line) => line.toLowerCase().includes(grep));
  }

  const tailLines = Math.max(1, Math.min(1000, opts?.tailLines ?? 120));
  const lines = logical.length > tailLines ? logical.slice(-tailLines) : logical;

  return {
    selected_text,
    lines,
    total_lines,
  };
}
