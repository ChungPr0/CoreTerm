import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import en from "@/shared/i18n/locales/en.json";
import {
  clampTermFontSize,
  clampTermLineHeight,
  clampTermScrollback,
  TERM_FONT_SIZE_MAX,
  TERM_FONT_SIZE_MIN,
  TERM_LINE_HEIGHT_MAX,
  TERM_LINE_HEIGHT_MIN,
  TERM_SCROLLBACK_MAX,
  TERM_SCROLLBACK_MIN,
} from "@/shared/defaults";
import { ActionsSettingsSection } from "../components/ActionsSettingsSection";
import { AppearanceSettingsSection } from "../components/AppearanceSettingsSection";
import { InteractionSettingsSection } from "../components/InteractionSettingsSection";
import {
  commitNumberDraft,
  liveCommitNumberDraft,
  matchesSettingsQuery,
} from "../components/SettingsPrimitives";
import { getMatchingSettingsCategories } from "../utils/settingsSearch";
import { DEFAULT_SETTINGS } from "../utils/settingsStorage";

describe("SettingsPrimitives helpers", () => {
  it("matchesSettingsQuery supports multi-token diacritic-insensitive Vietnamese (including đ/Đ) & English search", () => {
    expect(
      matchesSettingsQuery("bo dem cuon", "Bộ đệm cuộn ngược", "Đặt lại mặc định")
    ).toBe(true);
    expect(matchesSettingsQuery("dat lai", "Đặt lại mục này")).toBe(true);
    expect(
      matchesSettingsQuery("scroll buffer", "Scrollback Buffer", "Maximum lines")
    ).toBe(true);
    expect(matchesSettingsQuery("webgl gpu", "Font Size", "Pixels")).toBe(false);
    expect(matchesSettingsQuery("   ", "Anything")).toBe(true);
  });

  it("commitNumberDraft clamps out-of-range drafts and skips redundant commits", () => {
    // Unchanged value does not emit committed payload
    expect(commitNumberDraft("10000", 10000, clampTermScrollback)).toEqual({
      nextDraft: "10000",
    });

    // Out-of-bounds low or high draft clamps cleanly on commit
    expect(commitNumberDraft("100", 10000, clampTermScrollback)).toEqual({
      nextDraft: String(TERM_SCROLLBACK_MIN),
      committed: TERM_SCROLLBACK_MIN,
    });
    expect(commitNumberDraft("999999", 10000, clampTermScrollback)).toEqual({
      nextDraft: String(TERM_SCROLLBACK_MAX),
      committed: TERM_SCROLLBACK_MAX,
    });
    expect(commitNumberDraft("20000", 10000, clampTermScrollback)).toEqual({
      nextDraft: "20000",
      committed: 20000,
    });
  });

  it("liveCommitNumberDraft commits valid in-range numbers immediately without breaking intermediate edits", () => {
    // Empty or intermediate out-of-bounds digits wait for blur/Enter
    expect(
      liveCommitNumberDraft("", 16, TERM_FONT_SIZE_MIN, TERM_FONT_SIZE_MAX, clampTermFontSize)
    ).toBeUndefined();
    expect(
      liveCommitNumberDraft("1", 16, TERM_FONT_SIZE_MIN, TERM_FONT_SIZE_MAX, clampTermFontSize)
    ).toBeUndefined();
    expect(
      liveCommitNumberDraft("99", 16, TERM_FONT_SIZE_MIN, TERM_FONT_SIZE_MAX, clampTermFontSize)
    ).toBeUndefined();

    // Valid in-range integer commits immediately
    expect(
      liveCommitNumberDraft("18", 16, TERM_FONT_SIZE_MIN, TERM_FONT_SIZE_MAX, clampTermFontSize)
    ).toBe(18);
    // Unchanged value skips redundant commit
    expect(
      liveCommitNumberDraft("16", 16, TERM_FONT_SIZE_MIN, TERM_FONT_SIZE_MAX, clampTermFontSize)
    ).toBeUndefined();

    // Trailing decimal point waits for fraction digits, then commits immediately
    expect(
      liveCommitNumberDraft(
        "1.",
        1.0,
        TERM_LINE_HEIGHT_MIN,
        TERM_LINE_HEIGHT_MAX,
        clampTermLineHeight
      )
    ).toBeUndefined();
    expect(
      liveCommitNumberDraft(
        "1.25",
        1.0,
        TERM_LINE_HEIGHT_MIN,
        TERM_LINE_HEIGHT_MAX,
        clampTermLineHeight
      )
    ).toBe(1.25);
  });

  it("dynamically reflects custom shortcuts across Appearance, Interaction, and settings search", () => {
    const customSettings = {
      ...DEFAULT_SETTINGS,
      keybindings: {
        toggleFullscreen: "Alt+Enter",
        termOpenLink: "Alt+Click",
        termOpenLinkExternal: "Ctrl+Alt+Click",
      },
    };

    const appearanceHtml = renderToStaticMarkup(
      React.createElement(AppearanceSettingsSection, {
        settings: customSettings,
        query: "",
        onPatch: vi.fn(),
      })
    );
    expect(appearanceHtml).toContain("(Alt+Enter)");
    expect(appearanceHtml).not.toContain("(F11)");

    const interactionHtml = renderToStaticMarkup(
      React.createElement(InteractionSettingsSection, {
        settings: customSettings,
        query: "",
        onPatch: vi.fn(),
      })
    );
    expect(interactionHtml).toContain("Alt+Click");
    expect(interactionHtml).not.toContain("Ctrl+Click");

    const actionsHtml = renderToStaticMarkup(
      React.createElement(ActionsSettingsSection, {
        settings: customSettings,
        query: "",
        onPatch: vi.fn(),
      })
    );
    expect(actionsHtml).toContain(">Alt+Click</kbd>");
    expect(actionsHtml).toContain(">Ctrl+Alt+Click</kbd>");

    const translateEn = (key: string, params?: Record<string, string | number>) => {
      const parts = key.split(".");
      let cur: unknown = en;
      for (const p of parts) {
        cur = cur && typeof cur === "object" ? (cur as Record<string, unknown>)[p] : undefined;
      }
      if (typeof cur !== "string") return key;
      if (!params) return cur;
      return cur.replace(/\{\{(\w+)\}\}/g, (_, tok: string) =>
        tok in params ? String(params[tok]) : ""
      );
    };

    const fullscreenMatches = getMatchingSettingsCategories("Alt+Enter", {
      activeCategory: "general",
      availableShells: [],
      keybindings: customSettings.keybindings,
      t: translateEn,
    });
    expect(fullscreenMatches.has("appearance")).toBe(true);
    expect(fullscreenMatches.has("actions")).toBe(true);

    const openLinkMatches = getMatchingSettingsCategories("Alt+Click", {
      activeCategory: "general",
      availableShells: [],
      keybindings: customSettings.keybindings,
      t: translateEn,
    });
    expect(openLinkMatches.has("interaction")).toBe(true);
    expect(openLinkMatches.has("actions")).toBe(true);

    const oldFullscreenMatches = getMatchingSettingsCategories("F11", {
      activeCategory: "general",
      availableShells: [],
      keybindings: customSettings.keybindings,
      t: translateEn,
    });
    expect(oldFullscreenMatches.has("appearance")).toBe(false);
    expect(oldFullscreenMatches.has("actions")).toBe(true);
  });
});
