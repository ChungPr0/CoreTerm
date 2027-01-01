import React, { useEffect, useMemo, useState } from "react";
import {
  CornerDownLeft,
  FolderOpen,
  FolderSync,
  KeyRound,
  Lock,
  Monitor,
  Moon,
  Plug,
  Search,
  Server,
  Settings,
  Sun,
  X,
} from "lucide-react";
import type { HostProfileSummaryDto } from "@/modules/hosts";
import { useSettingsStore } from "@/modules/settings";
import type { ThemeMode } from "@/shared/theme";
import type { ShellProfile } from "@/shared/types/ipc";
import { useI18n, type TranslationParams } from "@/shared/i18n";
import { Button, IconButton, ModalShell, PathDisplay, ShellIcon } from "@/shared/ui";
import { getShortcutChord } from "@/shared/utils/shortcuts";

interface CommandPaletteProps {
  isOpen: boolean;
  isAppElevated?: boolean;
  profiles: HostProfileSummaryDto[];
  shellProfiles?: ShellProfile[];
  onClose: () => void;
  onSelectHost: (host: HostProfileSummaryDto) => void;
  onSelectShell?: (profile: ShellProfile, asAdmin?: boolean) => void;
  onOpenSftp?: (host: HostProfileSummaryDto) => void;
  onOpenExplorer?: () => void;
  onOpenMcp?: () => void;
  onOpenSettings?: () => void;
}

type PaletteItem =
  | { kind: "shell"; key: string; shell: ShellProfile }
  | { kind: "host"; key: string; host: HostProfileSummaryDto }
  | { kind: "explorer"; key: string }
  | { kind: "mcp"; key: string }
  | { kind: "settings"; key: string }
  | { kind: "theme"; key: string; mode: ThemeMode; label: string };

function buildCommandPaletteItems(opts: {
  query: string;
  profiles: HostProfileSummaryDto[];
  shellProfiles: ShellProfile[];
  canSelectShell: boolean;
  canOpenExplorer: boolean;
  canOpenMcp: boolean;
  canOpenSettings: boolean;
  t: (key: string, params?: TranslationParams) => string;
}): PaletteItem[] {
  const q = opts.query.trim().toLowerCase();
  const matchesAny = (...keywords: string[]) =>
    !q || keywords.some((kw) => kw.toLowerCase().includes(q));

  const matchedShells: PaletteItem[] = opts.canSelectShell
    ? opts.shellProfiles
        .filter((s) => matchesAny(s.name, s.kind, s.id, "local"))
        .map((shell) => ({ kind: "shell", key: `shell:${shell.id}`, shell }))
    : [];

  const matchedHosts: PaletteItem[] = opts.profiles
    .filter((p) =>
      matchesAny(p.alias, p.host, p.group_name || "", ...p.tags)
    )
    .map((host) => ({ kind: "host", key: `host:${host.id}`, host }));

  const matchedExplorer: PaletteItem[] =
    opts.canOpenExplorer &&
    matchesAny(opts.t("explorer.nav_label"), "files", "explorer", "folder", "quản lý tệp", "thư mục")
      ? [{ kind: "explorer", key: "app:explorer" }]
      : [];

  const matchedMcp: PaletteItem[] =
    opts.canOpenMcp &&
    matchesAny(opts.t("mcp.console_title"), "mcp", "agent", "tools", "tunnels")
      ? [{ kind: "mcp", key: "app:mcp" }]
      : [];

  const matchedSettings: PaletteItem[] =
    opts.canOpenSettings &&
    matchesAny(opts.t("settings.title"), "settings", "cài đặt", "preferences", "config")
      ? [{ kind: "settings", key: "app:settings" }]
      : [];

  const themeCandidates: Array<{ mode: ThemeMode; label: string; keywords: string }> = [
    {
      mode: "system",
      label: opts.t("palette.theme_cmd", { name: opts.t("settings.theme_system") }),
      keywords: "theme appearance system auto giao diện hệ thống tự động màu",
    },
    {
      mode: "light",
      label: opts.t("palette.theme_cmd", { name: opts.t("settings.theme_light") }),
      keywords: "theme appearance light bright giao diện sáng trắng màu",
    },
    {
      mode: "dark",
      label: opts.t("palette.theme_cmd", { name: opts.t("settings.theme_dark") }),
      keywords: "theme appearance dark night giao diện tối đêm màu",
    },
  ];
  const matchedThemes: PaletteItem[] = themeCandidates
    .filter((c) => !q || c.label.toLowerCase().includes(q) || c.keywords.includes(q))
    .map((c) => ({ kind: "theme", key: `theme:${c.mode}`, mode: c.mode, label: c.label }));

  return [
    ...matchedShells,
    ...matchedHosts,
    ...matchedExplorer,
    ...matchedMcp,
    ...matchedSettings,
    ...matchedThemes,
  ];
}

interface PaletteItemRowProps {
  isSelected: boolean;
  tooltip?: string;
  iconBoxClassName: string;
  icon: React.ReactNode;
  title: string;
  badges?: React.ReactNode;
  subtitle: React.ReactNode;
  subtitleMono?: boolean;
  actionLabel: string;
  extraAction?: React.ReactNode;
  onMouseEnter: () => void;
  onClick: (e: React.MouseEvent) => void;
}

const PaletteItemRow: React.FC<PaletteItemRowProps> = ({
  isSelected,
  tooltip,
  iconBoxClassName,
  icon,
  title,
  badges,
  subtitle,
  subtitleMono = false,
  actionLabel,
  extraAction,
  onMouseEnter,
  onClick,
}) => (
  <div
    data-tooltip={tooltip}
    onMouseEnter={onMouseEnter}
    onClick={onClick}
    className={`px-3 py-2 rounded-ct-md flex items-center justify-between gap-2 cursor-pointer transition-colors ${
      isSelected
        ? "bg-ct-accent-soft border border-ct-accent-border text-ct-fg"
        : "bg-transparent border border-transparent text-ct-fg-secondary hover:bg-ct-hover"
    }`}
  >
    <div className="flex items-center gap-2.5 min-w-0 flex-1">
      <span
        className={`inline-flex items-center justify-center w-5 h-5 rounded-ct-xs shrink-0 ${iconBoxClassName}`}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="font-semibold truncate text-ct-fg">{title}</span>
          {badges}
        </div>
        <div
          className={`text-[11px] text-ct-fg-muted truncate ${subtitleMono ? "font-mono" : ""}`}
        >
          {subtitle}
        </div>
      </div>
    </div>

    <div className="flex items-center gap-2 text-[10px] shrink-0">
      {extraAction}
      <div className="flex items-center gap-1 text-ct-accent-fg">
        <span>{actionLabel}</span>
        <CornerDownLeft className="w-3 h-3" />
      </div>
    </div>
  </div>
);

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  isAppElevated = false,
  profiles,
  shellProfiles = [],
  onClose,
  onSelectHost,
  onSelectShell,
  onOpenSftp,
  onOpenExplorer,
  onOpenMcp,
  onOpenSettings,
}) => {
  const { t } = useI18n();
  const keybindings = useSettingsStore((s) => s.settings.keybindings);
  const currentThemeMode = useSettingsStore((s) => s.settings.themeMode);
  const patchSettings = useSettingsStore((s) => s.patchSettings);
  const settingsShortcut = getShortcutChord("openSettings", keybindings);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);

  const items = useMemo(
    () =>
      buildCommandPaletteItems({
        query,
        profiles,
        shellProfiles,
        canSelectShell: Boolean(onSelectShell),
        canOpenExplorer: Boolean(onOpenExplorer),
        canOpenMcp: Boolean(onOpenMcp),
        canOpenSettings: Boolean(onOpenSettings),
        t,
      }),
    [profiles, shellProfiles, onSelectShell, onOpenExplorer, onOpenMcp, onOpenSettings, query, t]
  );

  useEffect(() => {
    if (isOpen) {
      setQuery("");
      setSelectedIndex(0);
    }
  }, [isOpen]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const activateItem = (item: PaletteItem, forceAdmin = false) => {
    if (item.kind === "shell") onSelectShell?.(item.shell, isAppElevated || forceAdmin);
    else if (item.kind === "explorer") onOpenExplorer?.();
    else if (item.kind === "mcp") onOpenMcp?.();
    else if (item.kind === "settings") onOpenSettings?.();
    else if (item.kind === "theme") patchSettings({ themeMode: item.mode });
    else onSelectHost(item.host);
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (items.length > 0) setSelectedIndex((prev) => (prev + 1) % items.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length > 0) setSelectedIndex((prev) => (prev - 1 + items.length) % items.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = items[selectedIndex];
      if (target) activateItem(target, e.ctrlKey);
    }
  };

  const shellAdminHint = isAppElevated
    ? t("app.running_admin_hint")
    : t("palette.ctrl_admin_hint");
  const hasShellResults = items.some((item) => item.kind === "shell");
  const accentIconBox = "bg-ct-accent-soft text-ct-accent-fg";

  const renderRow = (item: PaletteItem, idx: number) => {
    const common = {
      isSelected: idx === selectedIndex,
      onMouseEnter: () => setSelectedIndex(idx),
    };

    if (item.kind === "shell") {
      const { shell } = item;
      return (
        <PaletteItemRow
          key={item.key}
          {...common}
          tooltip={shellAdminHint}
          iconBoxClassName="bg-ct-subtle"
          icon={<ShellIcon profile={shell} isAdmin={isAppElevated} />}
          title={shell.name}
          badges={
            <span className="px-1.5 py-0.5 rounded-ct-xs bg-ct-subtle text-[10px] text-ct-fg-muted">
              {t("palette.local_shell")}
            </span>
          }
          subtitle={
            <PathDisplay
              path={shell.executable}
              suffix={shell.args.length > 0 ? shell.args.join(" ") : undefined}
              copyable={false}
              showTooltip={false}
            />
          }
          actionLabel={t("palette.open")}
          onClick={(e) => activateItem(item, e.ctrlKey)}
        />
      );
    }

    if (item.kind === "explorer") {
      return (
        <PaletteItemRow
          key={item.key}
          {...common}
          iconBoxClassName={accentIconBox}
          icon={<FolderOpen className="w-3 h-3" />}
          title={t("explorer.nav_label")}
          badges={
            <span className="px-1.5 py-0.5 rounded-ct-xs bg-ct-subtle text-[10px] text-ct-fg-muted">
              {t("palette.local_shell")}
            </span>
          }
          subtitle={t("palette.explorer_desc")}
          actionLabel={t("palette.open")}
          onClick={() => activateItem(item)}
        />
      );
    }

    if (item.kind === "mcp") {
      return (
        <PaletteItemRow
          key={item.key}
          {...common}
          iconBoxClassName={accentIconBox}
          icon={<Plug className="w-3 h-3" />}
          title={t("mcp.console_title")}
          subtitle={t("palette.mcp_desc")}
          actionLabel={t("palette.open")}
          onClick={() => activateItem(item)}
        />
      );
    }

    if (item.kind === "settings") {
      return (
        <PaletteItemRow
          key={item.key}
          {...common}
          iconBoxClassName={accentIconBox}
          icon={<Settings className="w-3 h-3" />}
          title={t("settings.title")}
          badges={
            <span className="px-1.5 py-0.5 rounded-ct-xs bg-ct-subtle text-[10px] text-ct-fg-muted font-mono">
              {settingsShortcut}
            </span>
          }
          subtitle={t("palette.settings_desc")}
          actionLabel={t("palette.open")}
          onClick={() => activateItem(item)}
        />
      );
    }

    if (item.kind === "theme") {
      const ThemeIcon = item.mode === "light" ? Sun : item.mode === "dark" ? Moon : Monitor;
      return (
        <PaletteItemRow
          key={item.key}
          {...common}
          iconBoxClassName={accentIconBox}
          icon={<ThemeIcon className="w-3 h-3" />}
          title={item.label}
          badges={
            currentThemeMode === item.mode ? (
              <span className="px-1.5 py-0.5 rounded-ct-xs bg-ct-success-soft border border-ct-success-border text-[10px] text-ct-success-fg">
                {t("palette.active_badge")}
              </span>
            ) : undefined
          }
          subtitle={t("palette.theme_desc")}
          actionLabel={t("palette.apply")}
          onClick={() => activateItem(item)}
        />
      );
    }

    const { host } = item;
    return (
      <PaletteItemRow
        key={item.key}
        {...common}
        iconBoxClassName={
          host.auth_method === "SSH_KEY"
            ? "bg-ct-success-soft text-ct-success-fg"
            : "bg-ct-warning-soft text-ct-warning-fg"
        }
        icon={
          host.auth_method === "SSH_KEY" ? (
            <KeyRound className="w-3 h-3" />
          ) : (
            <Lock className="w-3 h-3" />
          )
        }
        title={host.alias}
        badges={
          <>
            <span className="px-1.5 py-0.5 rounded-ct-xs bg-ct-subtle text-[10px] text-ct-fg-muted">
              {host.group_name}
            </span>
            {host.tags.map((tag) => (
              <span
                key={tag}
                className="px-1.5 py-0.5 rounded-ct-xs bg-ct-accent-soft text-ct-accent-fg text-[10px]"
              >
                #{tag}
              </span>
            ))}
          </>
        }
        subtitle={`${host.username}@${host.host}:${host.port}`}
        subtitleMono
        actionLabel={t("palette.connect")}
        extraAction={
          onOpenSftp ? (
            <Button
              size="xs"
              variant="outline"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                onOpenSftp(host);
                onClose();
              }}
              title={t("sftp.open_sftp_tab")}
              leftIcon={<FolderSync className="w-3 h-3 text-ct-accent-fg" />}
              className="h-5 px-1.5 text-[10px] border-ct-accent-border bg-ct-accent-soft text-ct-accent-fg hover:bg-ct-accent-soft-hover"
            >
              {t("sftp.title")}
            </Button>
          ) : undefined
        }
        onClick={() => activateItem(item)}
      />
    );
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      closeOnBackdrop
      containerClassName="items-start justify-center pt-8 sm:pt-12 p-3 sm:p-4"
      panelClassName="bg-ct-surface border border-ct-border rounded-ct-xl shadow-ct-modal w-full max-w-lg max-h-full flex flex-col overflow-hidden text-xs select-none"
    >
      <div onKeyDown={handleKeyDown} className="flex flex-col min-h-0 flex-1">
        <div className="px-3.5 py-2.5 border-b border-ct-border-subtle flex items-center gap-2">
          <Search className="w-4 h-4 text-ct-accent-fg shrink-0" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("palette.search")}
            className="w-full bg-transparent text-ct-fg placeholder:text-ct-fg-subtle focus:outline-none text-xs"
          />
          <IconButton
            size="xs"
            onClick={onClose}
            title={`${t("common.close")} (Esc)`}
            icon={<X className="w-3.5 h-3.5" />}
          />
        </div>

        <div className="max-h-72 overflow-y-auto py-1.5 pl-1.5 pr-[1px] space-y-1">
          {items.length === 0 ? (
            <div className="py-8 text-center text-ct-fg-muted flex flex-col items-center gap-1.5">
              <Server className="w-6 h-6 text-ct-fg-subtle" />
              <span>{t("palette.empty")}</span>
            </div>
          ) : (
            items.map(renderRow)
          )}
        </div>

        {hasShellResults && (
          <div className="border-t border-ct-border-subtle px-3.5 py-1.5 text-[10px] italic text-ct-fg-muted">
            {shellAdminHint}
          </div>
        )}
      </div>
    </ModalShell>
  );
};
