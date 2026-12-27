import {
  FolderOpen,
  FolderSync,
  Maximize2,
  Minimize2,
  Minus,
  Move,
  Server,
  Shield,
  Terminal as TerminalIcon,
  X,
} from "lucide-react";
import { ShellIcon, type ContextMenuEntry } from "@/shared/ui";
import { getShortcutChord } from "@/shared/utils/shortcuts";
import { useSettingsStore } from "@/modules/settings";
import type { WindowSysAction } from "../api/windowApi";
import type { ShellProfile, TerminalTabItem } from "../types";

export interface LocalTabLaunchOpts {
  profile?: ShellProfile;
  asAdmin?: boolean;
}

export interface BuildLaunchItemsOpts {
  t: (key: string, params?: Record<string, string | number>) => string;
  isAppElevated: boolean;
  shellProfiles: ShellProfile[];
  defaultShellProfile: ShellProfile | null;
  contextShell?: ShellProfile;
  onNewLocalTab: (opts?: LocalTabLaunchOpts) => void;
}

export function buildOpenSshMenuEntry(
  t: (key: string, params?: Record<string, string | number>) => string,
  id: string,
  onSelect: () => void
): ContextMenuEntry {
  return {
    id,
    label: t("ctx.ssh_open_tab"),
    icon: <Server className="h-3.5 w-3.5 text-ct-success-fg" />,
    onSelect,
  };
}

export function buildOpenSftpMenuEntry(
  t: (key: string, params?: Record<string, string | number>) => string,
  id: string,
  onSelect: () => void
): ContextMenuEntry {
  return {
    id,
    label: t("ctx.sftp_open_tab"),
    icon: <FolderSync className="h-3.5 w-3.5 text-ct-accent-fg" />,
    onSelect,
  };
}

export function buildOpenExplorerMenuEntry(
  t: (key: string, params?: Record<string, string | number>) => string,
  id: string,
  onSelect: () => void
): ContextMenuEntry {
  return {
    id,
    label: t("ctx.explorer_open_tab"),
    icon: <FolderOpen className="h-3.5 w-3.5 text-ct-accent-fg" />,
    onSelect,
  };
}

function buildSplitPanelToggleItem(opts: {
  t: (key: string, params?: Record<string, string | number>) => string;
  id: string;
  labelKey: "ctx.sftp_panel" | "ctx.explorer_panel";
  kind: "sftp" | "explorer";
  tab: TerminalTabItem;
  onToggle: (tabId: string) => void;
}): ContextMenuEntry {
  const isOpen = Boolean(opts.tab.sftpOpen);
  const Icon = opts.kind === "sftp" ? FolderSync : FolderOpen;
  return {
    id: opts.id,
    label: opts.t(opts.labelKey),
    icon: (
      <Icon
        className={`h-3.5 w-3.5 ${isOpen ? "text-ct-success-fg" : "text-ct-accent-fg"}`}
      />
    ),
    badge: {
      text: isOpen ? opts.t("ctx.state_on") : opts.t("ctx.state_off"),
      active: isOpen,
    },
    shortcut: getShortcutChord(
      "toggleSftpPanel",
      useSettingsStore.getState().settings.keybindings
    ),
    onSelect: () => opts.onToggle(opts.tab.tabId),
  };
}

export function buildSftpPanelItem(
  t: (key: string, params?: Record<string, string | number>) => string,
  id: string,
  tab: TerminalTabItem,
  onToggleSftp: (tabId: string) => void
): ContextMenuEntry {
  return buildSplitPanelToggleItem({
    t,
    id,
    labelKey: "ctx.sftp_panel",
    kind: "sftp",
    tab,
    onToggle: onToggleSftp,
  });
}

export function buildExplorerPanelItem(
  t: (key: string, params?: Record<string, string | number>) => string,
  id: string,
  tab: TerminalTabItem,
  onToggleExplorer: (tabId: string) => void
): ContextMenuEntry {
  return buildSplitPanelToggleItem({
    t,
    id,
    labelKey: "ctx.explorer_panel",
    kind: "explorer",
    tab,
    onToggle: onToggleExplorer,
  });
}

export function buildLaunchItems({
  t,
  isAppElevated,
  shellProfiles,
  defaultShellProfile,
  contextShell,
  onNewLocalTab,
}: BuildLaunchItemsOpts): ContextMenuEntry[] {
  const shells =
    shellProfiles.length > 0
      ? shellProfiles
      : defaultShellProfile
      ? [defaultShellProfile]
      : [];
  const primaryDefault = defaultShellProfile ?? shells[0] ?? null;
  if (!primaryDefault || shells.length === 0) {
    return [];
  }

  const adminTarget = contextShell ?? primaryDefault;
  const kb = useSettingsStore.getState().settings.keybindings;
  const newTabShortcut = getShortcutChord("newTab", kb);

  const mapShellEntries = (asAdmin: boolean): ContextMenuEntry[] =>
    shells.map((shell) => ({
      id: `${asAdmin ? "open-shell-admin" : "open-shell"}-${shell.id}`,
      label: shell.name,
      icon: <ShellIcon profile={shell} />,
      ...(asAdmin ? { highlight: "admin" as const } : {}),
      onSelect: () => onNewLocalTab({ profile: shell, asAdmin }),
    }));

  const adminSubmenu: ContextMenuEntry = {
    id: "open-shell-admin-submenu",
    label: t("ctx.open_shell_admin"),
    icon: <Shield className="h-3.5 w-3.5" />,
    highlight: "admin",
    children: mapShellEntries(true),
  };

  if (isAppElevated) {
    return [
      {
        id: "new-tab",
        label: t("ctx.new_tab_admin_name", { name: primaryDefault.name }),
        icon: <ShellIcon profile={primaryDefault} />,
        highlight: "admin",
        shortcut: newTabShortcut,
        onSelect: () =>
          onNewLocalTab({ profile: primaryDefault, asAdmin: true }),
      },
      adminSubmenu,
    ];
  }

  return [
    {
      id: "new-tab",
      label: t("ctx.new_tab_name", { name: primaryDefault.name }),
      icon: <ShellIcon profile={primaryDefault} />,
      shortcut: newTabShortcut,
      onSelect: () =>
        onNewLocalTab({ profile: primaryDefault, asAdmin: false }),
    },
    {
      id: "new-admin-tab",
      label: t("ctx.open_shell_admin_name", { name: adminTarget.name }),
      icon: <Shield className="h-3.5 w-3.5" />,
      highlight: "admin",
      onSelect: () => onNewLocalTab({ profile: adminTarget, asAdmin: true }),
    },
    {
      id: "open-shell-submenu",
      label: t("ctx.open_shell"),
      icon: <TerminalIcon className="h-3.5 w-3.5 text-ct-accent-fg" />,
      children: mapShellEntries(false),
    },
    adminSubmenu,
  ];
}

export function buildTabBarWindowMenu(
  t: (key: string, params?: Record<string, string | number>) => string,
  isMaximized: boolean,
  onAction: (action: WindowSysAction) => void,
  isFullscreen = false
): ContextMenuEntry[] {
  return [
    {
      id: "win-restore",
      label: t("window.restore"),
      icon: <Minimize2 className="h-3.5 w-3.5" />,
      disabled: !isMaximized && !isFullscreen,
      onSelect: () => onAction("restore"),
    },
    {
      id: "win-move",
      label: t("window.move"),
      icon: <Move className="h-3.5 w-3.5" />,
      disabled: isMaximized || isFullscreen,
      onSelect: () => onAction("move"),
    },
    {
      id: "win-minimize",
      label: t("window.minimize"),
      icon: <Minus className="h-3.5 w-3.5" />,
      onSelect: () => onAction("minimize"),
    },
    {
      id: "win-maximize",
      label: t("window.maximize"),
      icon: <Maximize2 className="h-3.5 w-3.5" />,
      disabled: isMaximized,
      onSelect: () => onAction("maximize"),
    },
    { type: "separator", id: "sep-win-close" },
    {
      id: "win-close",
      label: t("window.close"),
      icon: <X className="h-3.5 w-3.5" />,
      shortcut: "Alt+F4",
      danger: true,
      onSelect: () => onAction("close"),
    },
  ];
}
