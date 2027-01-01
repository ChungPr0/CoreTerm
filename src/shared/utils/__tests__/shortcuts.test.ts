import { describe, expect, it } from "vitest";
import {
  eventToMouseClickChord,
  eventToShortcutChord,
  findConflictingShortcut,
  getShortcutChord,
  isValidMouseClickChord,
  isValidShortcutChord,
  normalizeMouseClickChord,
  normalizeShortcutChord,
  sanitizeKeybindings,
  splitShortcutChord,
} from "../shortcuts";

describe("shortcuts utility", () => {
  it("normalizes key chords consistently and validates modifier/F-key rules", () => {
    expect(normalizeShortcutChord("ctrl + shift + t")).toBe("Ctrl+Shift+T");
    expect(normalizeShortcutChord("Alt + 1")).toBe("Alt+1");
    expect(normalizeShortcutChord("f11")).toBe("F11");
    expect(normalizeShortcutChord("Ctrl++")).toBe("Ctrl+=");
    expect(normalizeShortcutChord("Ctrl+-")).toBe("Ctrl+-");

    expect(isValidShortcutChord("Ctrl+Shift+T")).toBe(true);
    expect(isValidShortcutChord("Ctrl+W")).toBe(true);
    expect(isValidShortcutChord("Alt+D")).toBe(true);
    expect(isValidShortcutChord("F11")).toBe(true);

    expect(isValidShortcutChord("A")).toBe(false);
    expect(isValidShortcutChord("Shift+A")).toBe(false);
    expect(isValidShortcutChord("Tab")).toBe(false);
    expect(isValidShortcutChord("Alt+F4")).toBe(false);
  });

  it("converts DOM KeyboardEvents into canonical chords", () => {
    expect(
      eventToShortcutChord({
        key: "d",
        code: "KeyD",
        ctrlKey: true,
        shiftKey: true,
        altKey: false,
        metaKey: false,
      } as KeyboardEvent)
    ).toBe("Ctrl+Shift+D");

    expect(
      eventToShortcutChord({
        key: "Tab",
        code: "Tab",
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
        metaKey: false,
      } as KeyboardEvent)
    ).toBe("Ctrl+Tab");

    expect(
      eventToShortcutChord({
        key: "!",
        code: "Digit1",
        ctrlKey: true,
        shiftKey: true,
        altKey: false,
        metaKey: false,
      } as KeyboardEvent)
    ).toBe("Ctrl+Shift+1");

    expect(
      eventToShortcutChord({
        key: "Control",
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
        metaKey: false,
      } as KeyboardEvent)
    ).toBeNull();
  });

  it("detects conflicts and sanitizes persisted keybinding overrides", () => {
    const conflict = findConflictingShortcut("Ctrl+Shift+T", {}, "duplicateTab");
    expect(conflict?.id).toBe("newTab");
    expect(findConflictingShortcut("Ctrl+Shift+T", {}, "newTab")).toBeNull();

    const sanitized = sanitizeKeybindings({
      closeTab: "ctrl+w",
      newTab: "Ctrl+Shift+T", // matches default -> stripped
      duplicateTab: "Ctrl+W", // collides with closeTab -> dropped
      openSettings: "A", // invalid bare key -> dropped
      termClear: "Alt+F4", // reserved -> dropped
    });

    expect(sanitized).toEqual({ closeTab: "Ctrl+W" });
    expect(getShortcutChord("closeTab", sanitized)).toBe("Ctrl+W");
    expect(getShortcutChord("duplicateTab", sanitized)).toBe("Ctrl+Shift+D");
  });

  it("reserves Ctrl+F for Find while allowing termFind itself to bind Ctrl+F", () => {
    expect(findConflictingShortcut("Ctrl+F", {}, "termClear")?.id).toBe("termFind");
    expect(findConflictingShortcut("Ctrl+F", {}, "newTab")?.id).toBe("termFind");
    expect(findConflictingShortcut("Ctrl+F", {}, "termFind")).toBeNull();

    expect(sanitizeKeybindings({ termClear: "Ctrl+F" })).toEqual({});
    expect(sanitizeKeybindings({ termFind: "Ctrl+F" })).toEqual({
      termFind: "Ctrl+F",
    });
  });

  it("normalizes, validates, converts, and splits Modifier+Click chords", () => {
    expect(normalizeMouseClickChord("ctrl + click")).toBe("Ctrl+Click");
    expect(normalizeMouseClickChord("shift + cmd + click")).toBe("Ctrl+Shift+Click");
    expect(normalizeMouseClickChord("option + shift + click")).toBe("Alt+Shift+Click");
    expect(normalizeMouseClickChord("shift + alt + control + click")).toBe("Ctrl+Alt+Shift+Click");
    expect(normalizeMouseClickChord("shift+click")).toBe("Shift+Click");

    expect(normalizeMouseClickChord("Click")).toBeNull();
    expect(normalizeMouseClickChord("Click+Ctrl")).toBeNull();
    expect(normalizeMouseClickChord("Ctrl+Click+Click")).toBeNull();
    expect(normalizeMouseClickChord("Ctrl++Click")).toBeNull();
    expect(normalizeMouseClickChord("Ctrl+A")).toBeNull();

    expect(isValidMouseClickChord("Ctrl+Click")).toBe(true);
    expect(isValidMouseClickChord("Ctrl+Shift+Click")).toBe(true);
    expect(isValidMouseClickChord("Alt+Click")).toBe(true);
    expect(isValidMouseClickChord("Alt+Shift+Click")).toBe(true);
    expect(isValidMouseClickChord("Ctrl+Alt+Click")).toBe(true);
    expect(isValidMouseClickChord("Ctrl+Alt+Shift+Click")).toBe(true);

    expect(isValidMouseClickChord("Shift+Click")).toBe(false);
    expect(isValidMouseClickChord("Click")).toBe(false);
    expect(isValidMouseClickChord("ctrl+click")).toBe(false);
    expect(isValidMouseClickChord("Shift+Ctrl+Click")).toBe(false);

    expect(
      eventToMouseClickChord({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false })
    ).toBeNull();
    expect(
      eventToMouseClickChord({ ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })
    ).toBe("Ctrl+Click");
    expect(
      eventToMouseClickChord({ ctrlKey: false, metaKey: true, altKey: true, shiftKey: true })
    ).toBe("Ctrl+Alt+Shift+Click");
    expect(
      eventToMouseClickChord({ ctrlKey: false, metaKey: false, altKey: true, shiftKey: false })
    ).toBe("Alt+Click");
    expect(
      eventToMouseClickChord({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: true })
    ).toBe("Shift+Click");

    expect(splitShortcutChord("Ctrl+,")).toEqual(["Ctrl", ","]);
    expect(splitShortcutChord("Ctrl+=")).toEqual(["Ctrl", "="]);
    expect(splitShortcutChord("Ctrl+-")).toEqual(["Ctrl", "-"]);
    expect(splitShortcutChord("Ctrl+Click")).toEqual(["Ctrl", "Click"]);
    expect(splitShortcutChord("Ctrl+Shift+Click")).toEqual(["Ctrl", "Shift", "Click"]);
    expect(splitShortcutChord("F11")).toEqual(["F11"]);
    expect(splitShortcutChord("")).toEqual([]);
  });

  it("isolates conflicts by inputKind and sanitizes custom link-click bindings", () => {
    expect(findConflictingShortcut("Ctrl+Click", {}, "termOpenLinkExternal")?.id).toBe(
      "termOpenLink"
    );
    expect(findConflictingShortcut("Ctrl+Shift+Click", {}, "termOpenLink")?.id).toBe(
      "termOpenLinkExternal"
    );
    expect(findConflictingShortcut("Ctrl+Click", {}, "termOpenLink")).toBeNull();
    expect(findConflictingShortcut("Ctrl+Click", {}, "newTab")).toBeNull();
    expect(findConflictingShortcut("Ctrl+F", {}, "termOpenLink")).toBeNull();

    const customLinks = sanitizeKeybindings({
      termOpenLink: "alt+click",
      termOpenLinkExternal: "ctrl+alt+click",
    });
    expect(customLinks).toEqual({
      termOpenLink: "Alt+Click",
      termOpenLinkExternal: "Ctrl+Alt+Click",
    });
    expect(getShortcutChord("termOpenLink", customLinks)).toBe("Alt+Click");
    expect(getShortcutChord("termOpenLinkExternal", customLinks)).toBe("Ctrl+Alt+Click");

    // Swapping defaults succeeds; invalid Shift+Click, duplicates, and cross-kind chords are dropped
    expect(
      sanitizeKeybindings({
        termOpenLink: "Ctrl+Shift+Click",
        termOpenLinkExternal: "Ctrl+Click",
      })
    ).toEqual({
      termOpenLink: "Ctrl+Shift+Click",
      termOpenLinkExternal: "Ctrl+Click",
    });

    expect(
      sanitizeKeybindings({
        termOpenLink: "Shift+Click",
        termOpenLinkExternal: "Ctrl+K",
        closeTab: "Alt+Click",
      })
    ).toEqual({});

    expect(
      sanitizeKeybindings({
        termOpenLink: "Ctrl+Click", // matches default -> stripped
        termOpenLinkExternal: "Ctrl+Click", // collides with termOpenLink default -> dropped
      })
    ).toEqual({});
  });
});
