export type ReleaseNoteBlock =
  | { type: "heading"; text: string }
  | { type: "list"; items: string[] }
  | { type: "paragraph"; text: string };

export type InlineToken =
  | { type: "text"; text: string }
  | { type: "bold"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; label: string; url: string };

const DOWNLOADS_HEADING_RE = /^#{1,6}\s+downloads\b/i;
const HEADING_RE = /^#{1,6}\s+(.+)$/;
const BULLET_RE = /^\s*[-*]\s+(.+)$/;
const INLINE_RE =
  /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`|(https?:\/\/[^\s<)]+)/g;

/** Removes the GitHub `### Downloads` section that is redundant inside the in-app updater. */
export function stripDownloadsSection(raw: string): string {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let skipping = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!skipping && DOWNLOADS_HEADING_RE.test(trimmed)) {
      skipping = true;
      continue;
    }
    if (skipping) {
      if (trimmed === "" || BULLET_RE.test(line) || /^\s{2,}\S/.test(line)) {
        continue;
      }
      skipping = false;
    }
    out.push(line);
  }

  return out.join("\n").trim();
}

export function parseReleaseNoteBlocks(raw: string): ReleaseNoteBlock[] {
  const cleaned = stripDownloadsSection(raw);
  if (!cleaned) return [];

  const blocks: ReleaseNoteBlock[] = [];
  let currentList: string[] | null = null;

  const flushList = () => {
    if (currentList && currentList.length > 0) {
      blocks.push({ type: "list", items: currentList });
    }
    currentList = null;
  };

  for (const line of cleaned.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushList();
      continue;
    }

    const headingMatch = HEADING_RE.exec(trimmed);
    if (headingMatch) {
      flushList();
      blocks.push({ type: "heading", text: headingMatch[1].trim() });
      continue;
    }

    const bulletMatch = BULLET_RE.exec(line);
    if (bulletMatch) {
      if (!currentList) currentList = [];
      currentList.push(bulletMatch[1].trim());
      continue;
    }

    flushList();
    blocks.push({ type: "paragraph", text: trimmed });
  }

  flushList();
  return blocks;
}

export function parseInlineTokens(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let lastIndex = 0;

  INLINE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", text: text.slice(lastIndex, match.index) });
    }

    if (match[1] !== undefined && match[2] !== undefined) {
      tokens.push({ type: "link", label: match[1], url: match[2] });
    } else if (match[3] !== undefined) {
      tokens.push({ type: "bold", text: match[3] });
    } else if (match[4] !== undefined) {
      tokens.push({ type: "code", text: match[4] });
    } else if (match[5] !== undefined) {
      const cleanedUrl = match[5].replace(/[.,;:!?]+$/, "");
      const trailing = match[5].slice(cleanedUrl.length);
      tokens.push({ type: "link", label: cleanedUrl, url: cleanedUrl });
      if (trailing) {
        tokens.push({ type: "text", text: trailing });
      }
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: "text", text: text.slice(lastIndex) });
  }

  return tokens;
}
