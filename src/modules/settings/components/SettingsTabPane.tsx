import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  FileCode2,
  FolderSync,
  Keyboard,
  MousePointerClick,
  Palette,
  Plug,
  Rocket,
  RotateCcw,
  Search,
  Shield,
  Sliders,
  Terminal as TerminalIcon,
  TerminalSquare,
  X,
} from "lucide-react";
import { DEFAULT_SHELL_ID } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import type {
  SettingsCategoryId,
  ShellProfile,
  TerminalTabItem,
} from "@/shared/types/ipc";
import {
  ActionModal,
  Button,
  ConfirmDeleteModal,
  IconButton,
  Input,
  MenuItemButton,
} from "@/shared/ui";
import { getShortcutChord, SHORTCUT_DEFINITIONS } from "@/shared/utils/shortcuts";
import {
  formatShellArgs,
  mergeShells,
  resolveDefaultShell,
  useShellsStore,
} from "@/modules/terminal/hooks/useShellsStore";
import { useTabsStore } from "@/modules/workspace/hooks/useTabsStore";
import { windowApi } from "@/modules/workspace/api/windowApi";
import { McpSettingsSection } from "@/modules/mcp";
import { useSettingsStore } from "../useSettingsStore";
import { ActionsSettingsSection } from "./ActionsSettingsSection";
import { AppearanceSettingsSection } from "./AppearanceSettingsSection";
import { EditorSettingsSection } from "./EditorSettingsSection";
import { GeneralSettingsSection } from "./GeneralSettingsSection";
import { InteractionSettingsSection } from "./InteractionSettingsSection";
import { matchesSettingsQuery } from "./SettingsPrimitives";
import { SftpSettingsSection } from "./SftpSettingsSection";
import { ShellsSettingsSection } from "./ShellsSettingsSection";
import { SshSettingsSection } from "./SshSettingsSection";
import { StartupSettingsSection } from "./StartupSettingsSection";
import { TerminalSettingsSection } from "./TerminalSettingsSection";

interface SettingsTabPaneProps {
  tab: TerminalTabItem;
  isActive: boolean;
  shellProfiles: ShellProfile[];
  findToken?: number;
  onOpenVault?: () => void;
  onModalChange?: (tabId: string, open: boolean) => void;
}

type ResetPromptState =
  | { scope: "all" }
  | { scope: "section"; category: SettingsCategoryId; label: string }
  | null;

interface CategoryDef {
  id: SettingsCategoryId;
  labelKey: string;
  icon: React.ReactNode;
  group: "app" | "tools";
}

const CATEGORIES: CategoryDef[] = [
  { id: "general", labelKey: "settings.cat_general", icon: <Sliders className="w-3.5 h-3.5" />, group: "app" },
  { id: "startup", labelKey: "settings.cat_startup", icon: <Rocket className="w-3.5 h-3.5" />, group: "app" },
  { id: "appearance", labelKey: "settings.cat_appearance", icon: <Palette className="w-3.5 h-3.5" />, group: "app" },
  { id: "interaction", labelKey: "settings.cat_interaction", icon: <MousePointerClick className="w-3.5 h-3.5" />, group: "app" },
  { id: "actions", labelKey: "settings.cat_actions", icon: <Keyboard className="w-3.5 h-3.5" />, group: "app" },
  { id: "terminal", labelKey: "settings.cat_terminal", icon: <TerminalSquare className="w-3.5 h-3.5" />, group: "tools" },
  { id: "shells", labelKey: "settings.cat_shells", icon: <TerminalIcon className="w-3.5 h-3.5" />, group: "tools" },
  { id: "ssh", labelKey: "settings.cat_ssh", icon: <Shield className="w-3.5 h-3.5" />, group: "tools" },
  { id: "sftp", labelKey: "settings.cat_sftp", icon: <FolderSync className="w-3.5 h-3.5" />, group: "tools" },
  { id: "editor", labelKey: "settings.cat_editor", icon: <FileCode2 className="w-3.5 h-3.5" />, group: "tools" },
  { id: "mcp", labelKey: "settings.cat_mcp", icon: <Plug className="w-3.5 h-3.5" />, group: "tools" },
];

export const SettingsTabPane: React.FC<SettingsTabPaneProps> = ({
  tab,
  isActive,
  shellProfiles,
  findToken = 0,
  onOpenVault,
  onModalChange,
}) => {
  const { t, resetLocalePreference } = useI18n();
  const settings = useSettingsStore((s) => s.settings);
  const patchSettings = useSettingsStore((s) => s.patchSettings);
  const resetCategorySettings = useSettingsStore((s) => s.resetCategorySettings);
  const resetAllSettings = useSettingsStore((s) => s.resetAllSettings);
  const detectedFromStore = useShellsStore((s) => s.shells);

  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>(
    tab.settingsSection ?? "general"
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [deletingShell, setDeletingShell] = useState<ShellProfile | null>(null);
  const [resetPrompt, setResetPrompt] = useState<ResetPromptState>(null);
  const [isEditingShortcut, setIsEditingShortcut] = useState(false);
  const [resetSeq, setResetSeq] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const contentScrollRef = useRef<HTMLDivElement>(null);
  const prevFindTokenRef = useRef(findToken);

  useEffect(() => {
    if (tab.settingsSection) {
      setActiveCategory(tab.settingsSection);
      setSearchQuery("");
      contentScrollRef.current?.scrollTo({ top: 0 });
    }
  }, [tab.settingsSection]);

  useEffect(() => {
    if (findToken > prevFindTokenRef.current) {
      prevFindTokenRef.current = findToken;
      window.requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
    }
  }, [findToken]);

  const hasChildModal =
    isActive && (deletingShell !== null || resetPrompt !== null || isEditingShortcut);
  useEffect(() => {
    onModalChange?.(tab.tabId, hasChildModal);
    return () => {
      onModalChange?.(tab.tabId, false);
    };
  }, [hasChildModal, onModalChange, tab.tabId]);

  const selectCategory = (cat: SettingsCategoryId) => {
    setActiveCategory(cat);
    setSearchQuery("");
    useTabsStore.getState().setSettingsSection(tab.tabId, cat);
    contentScrollRef.current?.scrollTo({ top: 0 });
  };

  const isSearching = searchQuery.trim().length > 0;

  const matchingCategoryIds = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return new Set<SettingsCategoryId>([activeCategory]);

    const systemShells =
      detectedFromStore.length > 0
        ? detectedFromStore
        : shellProfiles.filter(
            (s) => !(settings.customShells ?? []).some((c) => c.id === s.id)
          );
    const availableShells = mergeShells(systemShells, settings.customShells ?? []);

    const matched = new Set<SettingsCategoryId>();
    if (
      matchesSettingsQuery(
        q,
        t("settings.cat_general"),
        t("settings.lang"),
        t("settings.lang_desc"),
        t("settings.lang_system"),
        t("settings.lang_vi"),
        t("settings.lang_en"),
        t("settings.context_menu_title"),
        t("settings.context_menu_desc"),
        t("settings.close_last_tab"),
        t("settings.close_last_tab_desc"),
        t("settings.group_updates"),
        t("settings.update_status_title"),
        t("settings.update_check_btn"),
        t("settings.update_auto_mode"),
        t("settings.update_mode_auto"),
        t("settings.update_mode_notify"),
        t("settings.update_mode_off"),
        t("settings.reset_section"),
        t("settings.reset_all_btn"),
        "explorer reset language update version release"
      )
    ) {
      matched.add("general");
    }
    if (
      matchesSettingsQuery(
        q,
        t("settings.cat_startup"),
        t("settings.cat_startup_desc"),
        t("settings.launch_on_startup"),
        t("settings.launch_on_startup_desc"),
        t("settings.startup_behavior"),
        t("settings.startup_default_profile"),
        t("settings.startup_restore_session"),
        t("settings.new_instance"),
        t("settings.ime_mode"),
        t("settings.launch_size"),
        t("settings.launch_mode"),
        t("settings.cols"),
        t("settings.rows"),
        t("settings.center_on_launch"),
        "startup window size ime fullscreen maximized"
      )
    ) {
      matched.add("startup");
    }
    if (
      matchesSettingsQuery(
        q,
        t("settings.cat_appearance"),
        t("settings.cat_appearance_desc"),
        t("settings.group_appearance"),
        t("settings.theme_mode"),
        t("settings.theme_mode_desc"),
        t("settings.theme_system"),
        t("settings.theme_light"),
        t("settings.theme_dark"),
        t("settings.group_window"),
        t("settings.group_tabs"),
        t("settings.use_active_tab_title"),
        t("settings.use_active_tab_title_desc"),
        t("settings.always_on_top"),
        t("settings.always_on_top_desc"),
        t("settings.show_admin_shield"),
        t("settings.show_admin_shield_desc"),
        t("settings.new_tab_position"),
        t("settings.new_tab_position_desc"),
        t("settings.new_tab_pos_end"),
        t("settings.new_tab_pos_after_current"),
        t("settings.tab_width_mode"),
        t("settings.tab_width_mode_desc"),
        t("settings.tab_width_equal"),
        t("settings.tab_width_title"),
        t("settings.tab_width_compact"),
        t("settings.show_tabs_fullscreen"),
        t("settings.show_tabs_fullscreen_desc"),
        "appearance theme dark light system mode window title always on top pin admin shield tab width compact fullscreen"
      )
    ) {
      matched.add("appearance");
    }
    if (
      matchesSettingsQuery(
        q,
        t("settings.cat_interaction"),
        t("settings.cat_interaction_desc"),
        t("settings.group_clipboard_mouse"),
        t("settings.group_warnings"),
        t("settings.term_copy_on_select"),
        t("settings.term_copy_on_select_desc"),
        t("settings.term_right_click_paste"),
        t("settings.term_right_click_paste_desc"),
        t("settings.term_trim_paste"),
        t("settings.term_trim_paste_desc"),
        t("settings.term_ctrl_scroll_zoom"),
        t("settings.term_ctrl_scroll_zoom_desc"),
        t("settings.term_detect_urls"),
        t("settings.term_detect_urls_desc"),
        t("settings.warn_close_multi_tabs"),
        t("settings.warn_close_multi_tabs_desc"),
        t("settings.warn_paste_large"),
        t("settings.warn_paste_large_desc"),
        t("settings.warn_paste_multiline"),
        t("settings.warn_paste_multiline_desc"),
        t("settings.warn_paste_multiline_bracketed"),
        t("settings.warn_paste_multiline_always"),
        t("settings.warn_paste_multiline_never"),
        "clipboard paste copy url link zoom scroll wheel warn warning newline bracketed 5 kib"
      )
    ) {
      matched.add("interaction");
    }
    if (
      SHORTCUT_DEFINITIONS.some((def) =>
        matchesSettingsQuery(
          q,
          t("settings.cat_actions"),
          t("settings.cat_actions_desc"),
          t("settings.group_tabs_window"),
          t(def.labelKey),
          getShortcutChord(def.id, settings.keybindings),
          def.defaultChord,
          "shortcut keybinding hotkey action"
        )
      )
    ) {
      matched.add("actions");
    }
    if (
      matchesSettingsQuery(
        q,
        t("settings.cat_terminal"),
        t("settings.term_font_family"),
        t("settings.term_font_size"),
        t("settings.term_line_height"),
        t("settings.term_cursor_style"),
        t("settings.term_cursor_blink"),
        t("settings.term_scrollback"),
        t("settings.term_webgl"),
        "font size buffer gpu"
      )
    ) {
      matched.add("terminal");
    }
    if (
      matchesSettingsQuery(
        q,
        t("settings.cat_shells"),
        t("settings.set_as_default"),
        t("app.default_badge"),
        t("settings.detected_shells"),
        t("settings.custom_shells"),
        t("settings.shell_add"),
        t("app.rescan"),
        ...availableShells.map((s) => `${s.name} ${s.executable}`)
      )
    ) {
      matched.add("shells");
    }
    if (
      matchesSettingsQuery(
        q,
        t("settings.cat_ssh"),
        t("settings.ssh_default_username"),
        t("settings.ssh_default_port"),
        t("settings.ssh_default_keepalive"),
        t("settings.ssh_default_host_checking"),
        t("settings.ssh_default_compression"),
        t("settings.ssh_default_forward_agent"),
        t("settings.ssh_default_auto_reconnect"),
        t("settings.ssh_default_reconnect_interval"),
        t("vault.title")
      )
    ) {
      matched.add("ssh");
    }
    if (
      matchesSettingsQuery(
        q,
        t("settings.cat_sftp"),
        t("settings.sftp_conflict_policy"),
        t("settings.sftp_show_hidden"),
        t("settings.sftp_show_local_split"),
        t("settings.sftp_confirm_transfer"),
        t("settings.sftp_double_click"),
        "explorer"
      )
    ) {
      matched.add("sftp");
    }
    if (
      matchesSettingsQuery(
        q,
        t("settings.cat_editor"),
        t("settings.editor_font_size"),
        t("settings.editor_tab_size"),
        t("settings.editor_word_wrap"),
        t("settings.editor_line_numbers"),
        t("settings.editor_active_line")
      )
    ) {
      matched.add("editor");
    }
    if (
      matchesSettingsQuery(
        q,
        t("settings.cat_mcp"),
        t("mcp.title"),
        t("mcp.enable_title"),
        t("mcp.config_title"),
        t("mcp.session_trust_title"),
        "mcp ai agent claude cursor pipe stdio"
      )
    ) {
      matched.add("mcp");
    }
    return matched;
  }, [
    activeCategory,
    detectedFromStore,
    searchQuery,
    settings.customShells,
    settings.keybindings,
    shellProfiles,
    t,
  ]);

  const handleConfirmDeleteShell = () => {
    if (!deletingShell) return;
    const nextCustom = (settings.customShells ?? []).filter(
      (c) => c.id !== deletingShell.id
    );
    const systemShells =
      detectedFromStore.length > 0
        ? detectedFromStore
        : shellProfiles.filter(
            (s) => !(settings.customShells ?? []).some((c) => c.id === s.id)
          );
    const nextAvail = mergeShells(systemShells, nextCustom);
    const wasDefault = settings.defaultShellId === deletingShell.id;
    const resolved = resolveDefaultShell(
      nextAvail,
      wasDefault ? DEFAULT_SHELL_ID : settings.defaultShellId
    );
    patchSettings({
      customShells: nextCustom,
      defaultShellId: resolved?.id ?? DEFAULT_SHELL_ID,
      defaultShellProfile: resolved ?? undefined,
    });
    setDeletingShell(null);
  };

  const handleConfirmReset = () => {
    if (!resetPrompt) return;
    if (resetPrompt.scope === "all") {
      resetAllSettings();
      resetLocalePreference();
      windowApi.startupSetEnabled(false).catch(() => {});
      setResetSeq((n) => n + 1);
    } else {
      resetCategorySettings(resetPrompt.category);
      if (resetPrompt.category === "general") {
        resetLocalePreference();
        setResetSeq((n) => n + 1);
      } else if (resetPrompt.category === "startup") {
        windowApi.startupSetEnabled(false).catch(() => {});
        setResetSeq((n) => n + 1);
      }
    }
    setResetPrompt(null);
  };

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden bg-ct-app text-xs text-ct-fg select-none">
      {/* Category Sidebar with Integrated Search */}
      <aside className="w-52 sm:w-56 shrink-0 border-r border-ct-border bg-ct-panel flex flex-col min-h-0">
        <div className="p-2.5 border-b border-ct-border-subtle shrink-0">
          <Input
            ref={searchInputRef}
            type="text"
            inputSize="sm"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && searchQuery) {
                e.preventDefault();
                e.stopPropagation();
                setSearchQuery("");
              }
            }}
            placeholder={t("settings.search_placeholder")}
            leftIcon={<Search className="w-3.5 h-3.5 text-ct-fg-subtle" />}
            rightIcon={
              searchQuery ? (
                <IconButton
                  size="xs"
                  onClick={() => setSearchQuery("")}
                  title={t("common.close")}
                  icon={<X className="w-3 h-3" />}
                />
              ) : undefined
            }
          />
        </div>

        <nav
          aria-label={t("settings.title")}
          className="flex-1 overflow-y-auto py-2.5 pl-2.5 pr-[5px] space-y-3"
        >
          {(["app", "tools"] as const).map((groupKey) => {
            const groupCats = CATEGORIES.filter((c) => c.group === groupKey);
            return (
              <div key={groupKey} className="space-y-1">
                <div className="px-3 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-ct-fg-subtle">
                  {t(groupKey === "app" ? "settings.nav_group_app" : "settings.nav_group_tools")}
                </div>
                {groupCats.map((cat) => {
                  const isSelected = !isSearching && activeCategory === cat.id;
                  const isMatchedInSearch =
                    isSearching && matchingCategoryIds.has(cat.id);
                  const focusStopCatId = !isSearching
                    ? activeCategory
                    : (CATEGORIES.find((c) => matchingCategoryIds.has(c.id))?.id ??
                      CATEGORIES[0].id);
                  return (
                    <MenuItemButton
                      key={cat.id}
                      active={isSelected}
                      data-settings-cat={cat.id}
                      tabIndex={cat.id === focusStopCatId ? 0 : -1}
                      onClick={() => selectCategory(cat.id)}
                      onKeyDown={(e) => {
                        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
                        e.preventDefault();
                        const curIdx = CATEGORIES.findIndex((c) => c.id === cat.id);
                        if (curIdx < 0) return;
                        const nextIdx =
                          e.key === "ArrowDown"
                            ? (curIdx + 1) % CATEGORIES.length
                            : (curIdx - 1 + CATEGORIES.length) % CATEGORIES.length;
                        const nextCat = CATEGORIES[nextIdx];
                        selectCategory(nextCat.id);
                        e.currentTarget
                          .closest("nav")
                          ?.querySelector<HTMLButtonElement>(
                            `button[data-settings-cat="${nextCat.id}"]`
                          )
                          ?.focus();
                      }}
                      className={`px-3 py-2 rounded-ct-lg font-medium border ${
                        isSelected
                          ? "border-ct-accent-border"
                          : isMatchedInSearch
                            ? "bg-ct-surface text-ct-fg border-ct-border"
                            : "border-transparent"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <span className={isSelected ? "text-ct-accent-fg" : "text-ct-fg-muted"}>
                          {cat.icon}
                        </span>
                        <span className="truncate">{t(cat.labelKey)}</span>
                      </span>
                      {isMatchedInSearch && (
                        <span className="h-1.5 w-1.5 rounded-full bg-ct-accent shrink-0" />
                      )}
                    </MenuItemButton>
                  );
                })}
              </div>
            );
          })}
        </nav>
      </aside>

      {/* Scrollable Content */}
      <div
        ref={contentScrollRef}
        className="min-h-0 flex-1 overflow-y-auto py-5 pl-5 pr-[15px] sm:py-6 sm:pl-6 sm:pr-[19px]"
      >
        <div className="mx-auto max-w-3xl space-y-8 pb-6">
            {isSearching && matchingCategoryIds.size === 0 ? (
              <div className="py-16 flex flex-col items-center justify-center gap-3 text-center">
                <Search className="w-7 h-7 text-ct-fg-subtle" />
                <p className="text-ct-fg-muted">{t("settings.search_empty")}</p>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setSearchQuery("")}
                >
                  {t("settings.search_clear")}
                </Button>
              </div>
            ) : (
              <>
                {(isSearching || activeCategory === "general") && (
                  <GeneralSettingsSection
                    settings={settings}
                    query={searchQuery}
                    resetSeq={resetSeq}
                    onPatch={patchSettings}
                    onResetSection={() =>
                      setResetPrompt({
                        scope: "section",
                        category: "general",
                        label: t("settings.cat_general"),
                      })
                    }
                    onRequestResetAll={() => setResetPrompt({ scope: "all" })}
                  />
                )}

                {(isSearching || activeCategory === "startup") && (
                  <StartupSettingsSection
                    settings={settings}
                    query={searchQuery}
                    resetSeq={resetSeq}
                    onPatch={patchSettings}
                    onResetSection={() =>
                      setResetPrompt({
                        scope: "section",
                        category: "startup",
                        label: t("settings.cat_startup"),
                      })
                    }
                  />
                )}

                {(isSearching || activeCategory === "appearance") && (
                  <AppearanceSettingsSection
                    settings={settings}
                    query={searchQuery}
                    onPatch={patchSettings}
                    onResetSection={() =>
                      setResetPrompt({
                        scope: "section",
                        category: "appearance",
                        label: t("settings.cat_appearance"),
                      })
                    }
                  />
                )}

                {(isSearching || activeCategory === "interaction") && (
                  <InteractionSettingsSection
                    settings={settings}
                    query={searchQuery}
                    onPatch={patchSettings}
                    onResetSection={() =>
                      setResetPrompt({
                        scope: "section",
                        category: "interaction",
                        label: t("settings.cat_interaction"),
                      })
                    }
                  />
                )}

                {(isSearching || activeCategory === "actions") && (
                  <ActionsSettingsSection
                    settings={settings}
                    query={searchQuery}
                    onPatch={patchSettings}
                    onEditingChange={setIsEditingShortcut}
                    onResetSection={() =>
                      setResetPrompt({
                        scope: "section",
                        category: "actions",
                        label: t("settings.cat_actions"),
                      })
                    }
                  />
                )}

                {(isSearching || activeCategory === "terminal") && (
                  <TerminalSettingsSection
                    settings={settings}
                    query={searchQuery}
                    onPatch={patchSettings}
                    onResetSection={() =>
                      setResetPrompt({
                        scope: "section",
                        category: "terminal",
                        label: t("settings.cat_terminal"),
                      })
                    }
                  />
                )}

                {(isSearching || activeCategory === "shells") && (
                  <ShellsSettingsSection
                    settings={settings}
                    shellProfiles={shellProfiles}
                    query={searchQuery}
                    onPatch={patchSettings}
                    onRequestDeleteShell={setDeletingShell}
                    onResetSection={() =>
                      setResetPrompt({
                        scope: "section",
                        category: "shells",
                        label: t("settings.cat_shells"),
                      })
                    }
                  />
                )}

                {(isSearching || activeCategory === "ssh") && (
                  <SshSettingsSection
                    settings={settings}
                    query={searchQuery}
                    onPatch={patchSettings}
                    onOpenVault={onOpenVault}
                    onResetSection={() =>
                      setResetPrompt({
                        scope: "section",
                        category: "ssh",
                        label: t("settings.cat_ssh"),
                      })
                    }
                  />
                )}

                {(isSearching || activeCategory === "sftp") && (
                  <SftpSettingsSection
                    settings={settings}
                    query={searchQuery}
                    onPatch={patchSettings}
                    onResetSection={() =>
                      setResetPrompt({
                        scope: "section",
                        category: "sftp",
                        label: t("settings.cat_sftp"),
                      })
                    }
                  />
                )}

                {(isSearching || activeCategory === "editor") && (
                  <EditorSettingsSection
                    settings={settings}
                    query={searchQuery}
                    onPatch={patchSettings}
                    onResetSection={() =>
                      setResetPrompt({
                        scope: "section",
                        category: "editor",
                        label: t("settings.cat_editor"),
                      })
                    }
                  />
                )}

                {(isSearching || activeCategory === "mcp") && (
                  <McpSettingsSection query={searchQuery} />
                )}
              </>
            )}
          </div>
      </div>

      <ConfirmDeleteModal
        isOpen={deletingShell !== null}
        title={t("settings.shell_delete_title")}
        itemName={deletingShell?.name ?? ""}
        itemDetail={
          deletingShell
            ? formatShellArgs(deletingShell.args)
              ? `${deletingShell.executable} ${formatShellArgs(deletingShell.args)}`
              : deletingShell.executable
            : undefined
        }
        onCancel={() => setDeletingShell(null)}
        onConfirm={handleConfirmDeleteShell}
      />

      <ActionModal
        isOpen={resetPrompt !== null}
        onClose={() => setResetPrompt(null)}
        title={
          resetPrompt?.scope === "all"
            ? t("settings.reset_all_confirm_title")
            : t("settings.reset_section_confirm_title")
        }
        subtitle={resetPrompt?.scope === "section" ? resetPrompt.label : undefined}
        icon={<AlertTriangle className="h-4 w-4" />}
        iconTone="warning"
        size="sm"
        confirmLabel={t("settings.reset_confirm_btn")}
        confirmVariant="danger"
        confirmIcon={<RotateCcw className="h-3.5 w-3.5" />}
        onConfirm={handleConfirmReset}
      >
        <p className="text-xs text-ct-fg-secondary leading-relaxed">
          {resetPrompt?.scope === "all"
            ? t("settings.reset_all_confirm_desc")
            : t("settings.reset_section_confirm_desc")}
        </p>
      </ActionModal>
    </div>
  );
};
