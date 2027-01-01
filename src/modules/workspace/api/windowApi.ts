import { invoke } from "@/shared/api/tauriClient";
import type { DefaultImeMode, LaunchMode, NewInstanceBehavior } from "@/modules/settings/types";
import type { AppStatusDto } from "../types";

export type WindowSysAction =
  | "restore"
  | "move"
  | "size"
  | "minimize"
  | "maximize"
  | "close";

export type WindowsStartupMode = "off" | "window" | "background";

export const windowApi = {
  appGetStatus(): Promise<AppStatusDto> {
    return invoke<AppStatusDto>("app_get_status", {});
  },

  appGetLaunchDir(): Promise<string | null> {
    return invoke<string | null>("app_get_launch_dir");
  },

  appGetLaunchFiles(): Promise<string[]> {
    return invoke<string[]>("app_get_launch_files");
  },

  contextMenuGetStatus(): Promise<boolean> {
    return invoke<boolean>("context_menu_get_status");
  },

  contextMenuSetEnabled(enabled: boolean): Promise<boolean> {
    return invoke<boolean>("context_menu_set_enabled", { enabled });
  },

  startupGetMode(): Promise<WindowsStartupMode> {
    return invoke<WindowsStartupMode>("startup_get_mode", {});
  },

  startupSetMode(mode: WindowsStartupMode): Promise<WindowsStartupMode> {
    return invoke<WindowsStartupMode>("startup_set_mode", { mode });
  },

  startupSyncPrefs(newInstanceBehavior: NewInstanceBehavior): Promise<void> {
    return invoke<void>("startup_sync_prefs", {
      new_instance_behavior: newInstanceBehavior,
    });
  },

  windowPresent(params?: {
    cols?: number;
    rows?: number;
    width?: number;
    height?: number;
    launchMode?: LaunchMode;
    centerOnLaunch?: boolean;
    alwaysOnTop?: boolean;
    isDark?: boolean;
  }): Promise<void> {
    return invoke<void>("window_present", {
      cols: params?.cols ?? null,
      rows: params?.rows ?? null,
      width: params?.width ?? null,
      height: params?.height ?? null,
      launch_mode: params?.launchMode ?? null,
      center_on_launch: params?.centerOnLaunch ?? null,
      always_on_top: params?.alwaysOnTop ?? null,
      is_dark: params?.isDark ?? null,
    });
  },

  windowSetTheme(isDark: boolean): Promise<void> {
    return invoke<void>("window_set_theme", { is_dark: isDark });
  },

  windowSetAlwaysOnTop(enabled: boolean): Promise<void> {
    return invoke<void>("window_set_always_on_top", { enabled });
  },

  windowToggleFullscreen(): Promise<boolean> {
    return invoke<boolean>("window_toggle_fullscreen", {});
  },

  windowIsFullscreen(): Promise<boolean> {
    return invoke<boolean>("window_is_fullscreen", {});
  },

  windowSetTitle(title: string): Promise<void> {
    return invoke<void>("window_set_title", { title });
  },

  windowApplyImeMode(mode: DefaultImeMode): Promise<void> {
    return invoke<void>("window_apply_ime_mode", { mode });
  },

  windowIsMaximized(): Promise<boolean> {
    return invoke<boolean>("window_is_maximized", {});
  },

  windowGetPosition(): Promise<[number, number]> {
    return invoke<[number, number]>("window_get_position", {});
  },

  windowSetPosition(x: number, y: number): Promise<void> {
    return invoke<void>("window_set_position", { x, y });
  },

  windowSysCommand(action: WindowSysAction): Promise<void> {
    return invoke<void>("window_sys_command", { action });
  },

  windowMinimize(): Promise<void> {
    return invoke<void>("window_minimize", {});
  },

  windowToggleMaximize(): Promise<void> {
    return invoke<void>("window_toggle_maximize", {});
  },

  windowRestoreFocus(): Promise<void> {
    return invoke<void>("window_restore_focus", {});
  },

  windowClose(): Promise<void> {
    return invoke<void>("window_close", {});
  },

  windowHideToTray(): Promise<void> {
    return invoke<void>("window_hide_to_tray", {});
  },

  windowOpenUrl(url: string): Promise<void> {
    return invoke<void>("window_open_url", { url });
  },

  windowOpenWithDefaultApp(path: string): Promise<void> {
    return invoke<void>("window_open_with_default_app", { path });
  },

  windowRevealInExplorer(path: string): Promise<void> {
    return invoke<void>("window_reveal_in_explorer", { path });
  },
};
