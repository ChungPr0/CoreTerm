import React from "react";
import { splitShortcutChord } from "@/shared/utils/shortcuts";

export type KbdSize = "xs" | "sm" | "md";
export type KbdTone = "default" | "accent" | "muted" | "ghost";

export interface KbdProps extends React.HTMLAttributes<HTMLElement> {
  size?: KbdSize;
  tone?: KbdTone;
}

const SIZE_CLASSES: Record<KbdSize, string> = {
  xs: "rounded-ct-xs px-1.5 py-0.5 text-[10px] leading-none",
  sm: "h-6 rounded-ct-md px-2 text-[11px] font-medium",
  md: "rounded-ct-md px-2 py-0.5 text-sm font-semibold",
};

const TONE_CLASSES: Record<KbdTone, string> = {
  default: "border border-ct-border bg-ct-surface text-ct-fg",
  accent: "border border-ct-accent-border bg-ct-accent-soft text-ct-accent-fg",
  muted: "border border-ct-border bg-ct-subtle text-ct-fg-muted",
  ghost: "text-ct-accent-fg",
};

export const Kbd: React.FC<KbdProps> = ({
  size = "xs",
  tone = "muted",
  className = "",
  children,
  ...rest
}) => (
  <kbd
    className={`inline-flex items-center justify-center font-mono select-none whitespace-nowrap ${SIZE_CLASSES[size]} ${TONE_CLASSES[tone]} ${className}`.trim()}
    {...rest}
  >
    {children}
  </kbd>
);

Kbd.displayName = "Kbd";

function canonicalizeKeycapToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower === "ctrl" || lower === "control" || lower === "cmd" || lower === "meta" || trimmed === "⌘" || trimmed === "⌃") {
    return "Ctrl";
  }
  if (lower === "alt" || lower === "option" || trimmed === "⌥") {
    return "Alt";
  }
  if (lower === "shift" || trimmed === "⇧") {
    return "Shift";
  }
  if (lower === "click") {
    return "Click";
  }
  return trimmed;
}

/**
 * Normalizes a shortcut chord string or keycap parts array:
 * - Always renders literal "Shift" (never "⇧")
 * - Always orders modifiers canonically: Ctrl -> Alt -> Shift -> remaining keys
 */
export function normalizeKeycapTokens(input: string | readonly string[]): string[] {
  const rawParts =
    typeof input === "string"
      ? splitShortcutChord(input)
      : input.flatMap((part) => (part.includes("+") && part.trim() !== "+" ? splitShortcutChord(part) : [part]));

  let hasCtrl = false;
  let hasAlt = false;
  let hasShift = false;
  const rest: string[] = [];

  for (const part of rawParts) {
    const token = canonicalizeKeycapToken(part);
    if (!token) continue;
    if (token === "Ctrl") hasCtrl = true;
    else if (token === "Alt") hasAlt = true;
    else if (token === "Shift") hasShift = true;
    else rest.push(token);
  }

  const ordered: string[] = [];
  if (hasCtrl) ordered.push("Ctrl");
  if (hasAlt) ordered.push("Alt");
  if (hasShift) ordered.push("Shift");
  ordered.push(...rest);
  return ordered;
}

export interface ShortcutKeycapsProps {
  shortcut: string | readonly string[];
  size?: KbdSize;
  tone?: KbdTone;
  separator?: React.ReactNode;
  className?: string;
}

export const ShortcutKeycaps: React.FC<ShortcutKeycapsProps> = ({
  shortcut,
  size = "xs",
  tone = "muted",
  separator = "+",
  className = "",
}) => {
  const tokens = normalizeKeycapTokens(shortcut);
  if (tokens.length === 0) return null;

  return (
    <span className={`inline-flex shrink-0 items-center gap-1 ${className}`.trim()}>
      {tokens.map((cap, idx) => (
        <React.Fragment key={`${cap}-${idx}`}>
          {idx > 0 && separator !== null && (
            <span className="text-[10px] text-ct-fg-subtle">{separator}</span>
          )}
          <Kbd size={size} tone={tone}>
            {cap}
          </Kbd>
        </React.Fragment>
      ))}
    </span>
  );
};

ShortcutKeycaps.displayName = "ShortcutKeycaps";
