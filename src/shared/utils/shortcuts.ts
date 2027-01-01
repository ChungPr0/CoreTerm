export type ShortcutActionId =
  | "newTab"
  | "duplicateTab"
  | "closeTab"
  | "nextTab"
  | "prevTab"
  | "commandPalette"
  | "toggleSidebar"
  | "toggleSftpPanel"
  | "openSettings"
  | "toggleFullscreen"
  | "termCopy"
  | "termPaste"
  | "termSelectAll"
  | "termClear"
  | "termFind"
  | "termZoomIn"
  | "termZoomOut"
  | "termZoomReset"
  | "termOpenLink"
  | "termOpenLinkExternal";

export type ShortcutScope = "global" | "terminal";
export type ShortcutInputKind = "keyboard" | "mouse_click";

export interface ShortcutDefinition {
  id: ShortcutActionId;
  scope: ShortcutScope;
  inputKind?: ShortcutInputKind;
  defaultChord: string;
  labelKey: string;
}

export type KeybindingOverrides = Partial<Record<ShortcutActionId, string>>;

export const SHORTCUT_DEFINITIONS: readonly ShortcutDefinition[] = [
  { id: "newTab", scope: "global", defaultChord: "Ctrl+Shift+T", labelKey: "settings.action_new_tab" },
  { id: "duplicateTab", scope: "global", defaultChord: "Ctrl+Shift+D", labelKey: "settings.action_duplicate_tab" },
  { id: "closeTab", scope: "global", defaultChord: "Ctrl+Shift+W", labelKey: "settings.action_close_tab" },
  { id: "nextTab", scope: "global", defaultChord: "Ctrl+Tab", labelKey: "settings.action_next_tab" },
  { id: "prevTab", scope: "global", defaultChord: "Ctrl+Shift+Tab", labelKey: "settings.action_prev_tab" },
  { id: "commandPalette", scope: "global", defaultChord: "Ctrl+Shift+K", labelKey: "settings.action_command_palette" },
  { id: "toggleSidebar", scope: "global", defaultChord: "Ctrl+Shift+B", labelKey: "settings.action_toggle_sidebar" },
  { id: "toggleSftpPanel", scope: "global", defaultChord: "Ctrl+Shift+E", labelKey: "settings.action_toggle_sftp" },
  { id: "openSettings", scope: "global", defaultChord: "Ctrl+,", labelKey: "settings.action_open_settings" },
  { id: "toggleFullscreen", scope: "global", defaultChord: "F11", labelKey: "settings.action_toggle_fullscreen" },
  { id: "termCopy", scope: "terminal", defaultChord: "Ctrl+Shift+C", labelKey: "settings.action_term_copy" },
  { id: "termPaste", scope: "terminal", defaultChord: "Ctrl+Shift+V", labelKey: "settings.action_term_paste" },
  { id: "termSelectAll", scope: "terminal", defaultChord: "Ctrl+Shift+A", labelKey: "settings.action_term_select_all" },
  { id: "termClear", scope: "terminal", defaultChord: "Ctrl+Shift+L", labelKey: "settings.action_term_clear" },
  { id: "termFind", scope: "global", defaultChord: "Ctrl+Shift+F", labelKey: "settings.action_term_find" },
  { id: "termZoomIn", scope: "terminal", defaultChord: "Ctrl+=", labelKey: "settings.action_term_zoom_in" },
  { id: "termZoomOut", scope: "terminal", defaultChord: "Ctrl+-", labelKey: "settings.action_term_zoom_out" },
  { id: "termZoomReset", scope: "terminal", defaultChord: "Ctrl+0", labelKey: "settings.action_term_zoom_reset" },
  {
    id: "termOpenLink",
    scope: "terminal",
    inputKind: "mouse_click",
    defaultChord: "Ctrl+Click",
    labelKey: "settings.action_term_open_link",
  },
  {
    id: "termOpenLinkExternal",
    scope: "terminal",
    inputKind: "mouse_click",
    defaultChord: "Ctrl+Shift+Click",
    labelKey: "settings.action_term_open_link_external",
  },
] as const;

const SHORTCUT_DEFS_BY_ID: ReadonlyMap<ShortcutActionId, ShortcutDefinition> = new Map(
  SHORTCUT_DEFINITIONS.map((def) => [def.id, def])
);

export const DEFAULT_KEYBINDINGS: Record<ShortcutActionId, string> = SHORTCUT_DEFINITIONS.reduce(
  (acc, item) => {
    acc[item.id] = item.defaultChord;
    return acc;
  },
  {} as Record<ShortcutActionId, string>
);

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "OS", "AltGraph"]);

const SPECIAL_KEY_ALIASES: Record<string, string> = {
  tab: "Tab",
  enter: "Enter",
  backspace: "Backspace",
  delete: "Delete",
  insert: "Insert",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  up: "Up",
  down: "Down",
  left: "Left",
  right: "Right",
  space: "Space",
  plus: "=",
  minus: "-",
};

function normalizeBaseKeyFromToken(rawToken: string): string | null {
  const trimmed = rawToken.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === "ctrl" || lower === "control" || lower === "alt" || lower === "shift" || lower === "meta") {
    return null;
  }
  if (/^f([1-9]|1[0-2])$/i.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  if (SPECIAL_KEY_ALIASES[lower]) {
    return SPECIAL_KEY_ALIASES[lower];
  }
  if (trimmed.length === 1 && trimmed.charCodeAt(0) > 0x20 && trimmed.charCodeAt(0) < 0x7f) {
    if (trimmed === "+") return "=";
    if (trimmed === "_") return "-";
    return trimmed.toUpperCase();
  }
  return null;
}

export function normalizeShortcutChord(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const tokens = trimmed.split("+").map((t) => t.trim()).filter(Boolean);
  // Handle trailing "+" token like "Ctrl++" -> "="
  const hasTrailingPlus = /\+\s*\+$/.test(trimmed);
  let ctrl = false;
  let alt = false;
  let shift = false;
  let baseKey: string | null = hasTrailingPlus ? "=" : null;

  for (const tok of tokens) {
    const lower = tok.toLowerCase();
    if (lower === "ctrl" || lower === "control" || lower === "cmd" || lower === "meta") {
      ctrl = true;
    } else if (lower === "alt" || lower === "option") {
      alt = true;
    } else if (lower === "shift") {
      shift = true;
    } else if (!baseKey) {
      baseKey = normalizeBaseKeyFromToken(tok);
      if (!baseKey) return null;
    } else {
      return null;
    }
  }

  if (!baseKey) return null;
  const out: string[] = [];
  if (ctrl) out.push("Ctrl");
  if (alt) out.push("Alt");
  if (shift) out.push("Shift");
  out.push(baseKey);
  return out.join("+");
}

export function isValidShortcutChord(chord: string): boolean {
  const normalized = normalizeShortcutChord(chord);
  if (!normalized || normalized !== chord) return false;
  if (normalized === "Alt+F4") return false;
  const parts = normalized.split("+");
  const key = parts[parts.length - 1];
  const hasCtrlOrAlt = parts.includes("Ctrl") || parts.includes("Alt");
  const isFnKey = /^F([1-9]|1[0-2])$/.test(key);
  return hasCtrlOrAlt || isFnKey;
}

export function eventToShortcutChord(e: KeyboardEvent): string | null {
  if (e.ctrlKey && e.metaKey) return null;
  if (MODIFIER_KEYS.has(e.key)) return null;

  const ctrl = e.ctrlKey || e.metaKey;
  const alt = e.altKey;
  const shift = e.shiftKey;
  const code = e.code ?? "";

  let baseKey: string | null = null;
  if (/^F([1-9]|1[0-2])$/i.test(e.key)) {
    baseKey = e.key.toUpperCase();
  } else if (e.key === " ") {
    baseKey = "Space";
  } else if (code.startsWith("Digit") && code.length === 6) {
    baseKey = code.slice(5);
  } else if (code.startsWith("Key") && code.length === 4) {
    baseKey = code.slice(3).toUpperCase();
  } else if (code === "Minus" || code === "NumpadSubtract" || e.key === "-" || e.key === "_") {
    baseKey = "-";
  } else if (code === "Equal" || code === "NumpadAdd" || e.key === "=" || e.key === "+") {
    baseKey = "=";
  } else if (code === "Comma" || e.key === ",") {
    baseKey = ",";
  } else if (code === "Period" || e.key === ".") {
    baseKey = ".";
  } else if (code === "Slash" || e.key === "/") {
    baseKey = "/";
  } else if (code === "Backquote" || e.key === "`") {
    baseKey = "`";
  } else {
    baseKey = normalizeBaseKeyFromToken(e.key);
  }

  if (!baseKey) return null;
  const out: string[] = [];
  if (ctrl) out.push("Ctrl");
  if (alt) out.push("Alt");
  if (shift) out.push("Shift");
  out.push(baseKey);
  return out.join("+");
}

export function normalizeMouseClickChord(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const rawTokens = trimmed.split("+");
  if (rawTokens.some((tok) => !tok.trim())) return null;
  const tokens = rawTokens.map((tok) => tok.trim());

  let ctrl = false;
  let alt = false;
  let shift = false;
  let hasClick = false;

  for (let i = 0; i < tokens.length; i++) {
    const lower = tokens[i].toLowerCase();
    if (lower === "ctrl" || lower === "control" || lower === "cmd" || lower === "meta") {
      ctrl = true;
    } else if (lower === "alt" || lower === "option") {
      alt = true;
    } else if (lower === "shift") {
      shift = true;
    } else if (lower === "click" && i === tokens.length - 1 && !hasClick) {
      hasClick = true;
    } else {
      return null;
    }
  }

  if (!hasClick || (!ctrl && !alt && !shift)) return null;
  const out: string[] = [];
  if (ctrl) out.push("Ctrl");
  if (alt) out.push("Alt");
  if (shift) out.push("Shift");
  out.push("Click");
  return out.join("+");
}

export function isValidMouseClickChord(chord: string): boolean {
  const normalized = normalizeMouseClickChord(chord);
  if (!normalized || normalized !== chord) return false;
  const parts = normalized.split("+");
  return parts.includes("Ctrl") || parts.includes("Alt");
}

export function eventToMouseClickChord(
  e: Pick<MouseEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">
): string | null {
  const ctrl = e.ctrlKey || e.metaKey;
  const alt = e.altKey;
  const shift = e.shiftKey;
  if (!ctrl && !alt && !shift) return null;
  const out: string[] = [];
  if (ctrl) out.push("Ctrl");
  if (alt) out.push("Alt");
  if (shift) out.push("Shift");
  out.push("Click");
  return out.join("+");
}

export function splitShortcutChord(chord: string): string[] {
  const trimmed = chord.trim();
  if (!trimmed) return [];
  const hasTrailingPlus = /\+\s*\+$/.test(trimmed);
  const tokens = trimmed
    .split("+")
    .map((t) => t.trim())
    .filter(Boolean);
  if (hasTrailingPlus) tokens.push("+");
  return tokens;
}

export function normalizeShortcutForDef(
  def: ShortcutDefinition,
  raw: string
): string | null {
  return def.inputKind === "mouse_click"
    ? normalizeMouseClickChord(raw)
    : normalizeShortcutChord(raw);
}

export function isValidShortcutForDef(
  def: ShortcutDefinition,
  chord: string
): boolean {
  return def.inputKind === "mouse_click"
    ? isValidMouseClickChord(chord)
    : isValidShortcutChord(chord);
}

export function getShortcutChord(
  actionId: ShortcutActionId,
  overrides?: KeybindingOverrides
): string {
  const def = SHORTCUT_DEFS_BY_ID.get(actionId);
  const custom = overrides?.[actionId];
  if (def && custom && isValidShortcutForDef(def, custom)) {
    return custom;
  }
  return DEFAULT_KEYBINDINGS[actionId];
}

export function findConflictingShortcut(
  chord: string,
  overrides: KeybindingOverrides | undefined,
  ignoreActionId?: ShortcutActionId
): ShortcutDefinition | null {
  const targetKind: ShortcutInputKind = ignoreActionId
    ? (SHORTCUT_DEFS_BY_ID.get(ignoreActionId)?.inputKind ?? "keyboard")
    : isValidMouseClickChord(chord)
      ? "mouse_click"
      : "keyboard";

  for (const def of SHORTCUT_DEFINITIONS) {
    if (def.id === ignoreActionId) continue;
    if ((def.inputKind ?? "keyboard") !== targetKind) continue;
    if (getShortcutChord(def.id, overrides) === chord) {
      return def;
    }
  }
  if (targetKind === "keyboard" && chord === "Ctrl+F" && ignoreActionId !== "termFind") {
    return SHORTCUT_DEFS_BY_ID.get("termFind") ?? null;
  }
  return null;
}

export function sanitizeKeybindings(raw: unknown): KeybindingOverrides {
  if (!raw || typeof raw !== "object") return {};
  const obj = raw as Record<string, unknown>;
  const candidateEntries: Array<[ShortcutActionId, string]> = [];
  const candidateIds = new Set<ShortcutActionId>();

  for (const [key, val] of Object.entries(obj)) {
    const def = SHORTCUT_DEFS_BY_ID.get(key as ShortcutActionId);
    if (!def || typeof val !== "string") continue;
    const normalized = normalizeShortcutForDef(def, val);
    if (!normalized || !isValidShortcutForDef(def, normalized)) continue;
    if (normalized === def.defaultChord) continue;
    candidateEntries.push([def.id, normalized]);
    candidateIds.add(def.id);
  }

  const usedKey = (def: ShortcutDefinition, chord: string) =>
    `${def.inputKind ?? "keyboard"}:${chord}`;

  const used = new Set<string>();
  for (const def of SHORTCUT_DEFINITIONS) {
    if (!candidateIds.has(def.id)) {
      used.add(usedKey(def, def.defaultChord));
    }
  }
  const termFindUsesCtrlF = candidateEntries.some(
    ([id, ch]) => id === "termFind" && ch === "Ctrl+F"
  );
  if (!termFindUsesCtrlF) {
    used.add("keyboard:Ctrl+F");
  }

  const sanitized: KeybindingOverrides = {};
  for (const [id, custom] of candidateEntries) {
    const def = SHORTCUT_DEFS_BY_ID.get(id);
    if (!def) continue;
    const k = usedKey(def, custom);
    if (used.has(k)) {
      used.add(usedKey(def, def.defaultChord));
      continue;
    }
    used.add(k);
    sanitized[id] = custom;
  }
  return sanitized;
}
