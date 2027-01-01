import type { SettingsCategoryId, ShellProfile } from "@/shared/types/ipc";
import {
  getShortcutChord,
  SHORTCUT_DEFINITIONS,
  type KeybindingOverrides,
} from "@/shared/utils/shortcuts";
import { matchesSettingsQuery } from "../components/SettingsPrimitives";

interface SettingsSearchOptions {
  activeCategory: SettingsCategoryId;
  availableShells: ShellProfile[];
  keybindings: KeybindingOverrides;
  t: (key: string, params?: Record<string, string | number>) => string;
}

export function getMatchingSettingsCategories(
  searchQuery: string,
  { activeCategory, availableShells, keybindings, t }: SettingsSearchOptions
): Set<SettingsCategoryId> {
  const q = searchQuery.trim();
  if (!q) return new Set<SettingsCategoryId>([activeCategory]);

  const fullscreenShortcut = getShortcutChord("toggleFullscreen", keybindings);
  const openLinkShortcut = getShortcutChord("termOpenLink", keybindings);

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
      t("settings.launch_on_startup_off"),
      t("settings.launch_on_startup_window"),
      t("settings.launch_on_startup_background"),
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
      "startup window size ime fullscreen maximized tray mcp"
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
      t("settings.show_tabs_fullscreen_desc", { shortcut: fullscreenShortcut }),
      fullscreenShortcut,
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
      t("settings.group_link_clicking"),
      t("settings.term_link_plain_click"),
      t("settings.term_link_plain_click_desc", { shortcut: openLinkShortcut }),
      t("settings.term_link_mode_menu"),
      t("settings.term_link_mode_open"),
      t("settings.term_link_mode_ctrl_only", { shortcut: openLinkShortcut }),
      openLinkShortcut,
      t("settings.term_link_middle_click"),
      t("settings.term_link_middle_click_desc"),
      t("settings.term_link_middle_default"),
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
        getShortcutChord(def.id, keybindings),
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
}
