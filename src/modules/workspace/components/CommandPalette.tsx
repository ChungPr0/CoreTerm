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
import { useSettingsStore } from "@/modules/settings/useSettingsStore";
import type { ThemeMode } from "@/shared/theme";
import type { ShellProfile } from "@/shared/types/ipc";
import { useI18n } from "@/shared/i18n";
import { Button, IconButton, ModalShell } from "@/shared/ui";
import { getShortcutChord } from "@/shared/utils/shortcuts";
import { ShellIcon } from "./ShellIcon";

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

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const matchedShells: PaletteItem[] = (
      onSelectShell
        ? shellProfiles.filter((s) => {
            if (!q) return true;
            return (
              s.name.toLowerCase().includes(q) ||
              s.kind.toLowerCase().includes(q) ||
              s.id.toLowerCase().includes(q) ||
              "local".includes(q)
            );
          })
        : []
    ).map((shell) => ({ kind: "shell", key: `shell:${shell.id}`, shell }));

    const matchedHosts: PaletteItem[] = profiles
      .filter((p) => {
        if (!q) return true;
        return (
          p.alias.toLowerCase().includes(q) ||
          p.host.toLowerCase().includes(q) ||
          (p.group_name || "").toLowerCase().includes(q) ||
          p.tags.some((tag) => tag.toLowerCase().includes(q))
        );
      })
      .map((host) => ({ kind: "host", key: `host:${host.id}`, host }));

    const explorerTitle = t("explorer.nav_label").toLowerCase();
    const matchExplorer =
      Boolean(onOpenExplorer) &&
      (!q ||
        explorerTitle.includes(q) ||
        "files".includes(q) ||
        "explorer".includes(q) ||
        "folder".includes(q) ||
        "quản lý tệp".includes(q) ||
        "thư mục".includes(q));
    const matchedExplorer: PaletteItem[] = matchExplorer
      ? [{ kind: "explorer", key: "app:explorer" }]
      : [];

    const mcpTitle = t("mcp.console_title").toLowerCase();
    const matchMcp =
      Boolean(onOpenMcp) &&
      (!q ||
        mcpTitle.includes(q) ||
        "mcp".includes(q) ||
        "agent".includes(q) ||
        "tools".includes(q) ||
        "tunnels".includes(q));
    const matchedMcp: PaletteItem[] = matchMcp
      ? [{ kind: "mcp", key: "app:mcp" }]
      : [];

    const settingsTitle = t("settings.title").toLowerCase();
    const matchSettings =
      Boolean(onOpenSettings) &&
      (!q ||
        settingsTitle.includes(q) ||
        "settings".includes(q) ||
        "cài đặt".includes(q) ||
        "preferences".includes(q) ||
        "config".includes(q));
    const matchedSettings: PaletteItem[] = matchSettings
      ? [{ kind: "settings", key: "app:settings" }]
      : [];

    const themeCandidates: Array<{ mode: ThemeMode; label: string; keywords: string }> = [
      {
        mode: "system",
        label: t("palette.theme_cmd", { name: t("settings.theme_system") }),
        keywords: "theme appearance system auto giao diện hệ thống tự động màu",
      },
      {
        mode: "light",
        label: t("palette.theme_cmd", { name: t("settings.theme_light") }),
        keywords: "theme appearance light bright giao diện sáng trắng màu",
      },
      {
        mode: "dark",
        label: t("palette.theme_cmd", { name: t("settings.theme_dark") }),
        keywords: "theme appearance dark night giao diện tối đêm màu",
      },
    ];
    const matchedThemes: PaletteItem[] = themeCandidates
      .filter(
        (c) =>
          !q ||
          c.label.toLowerCase().includes(q) ||
          c.keywords.includes(q)
      )
      .map((c) => ({
        kind: "theme",
        key: `theme:${c.mode}`,
        mode: c.mode,
        label: c.label,
      }));

    return [
      ...matchedShells,
      ...matchedHosts,
      ...matchedExplorer,
      ...matchedMcp,
      ...matchedSettings,
      ...matchedThemes,
    ];
  }, [profiles, shellProfiles, onSelectShell, onOpenExplorer, onOpenMcp, onOpenSettings, query, t]);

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
    if (item.kind === "shell") {
      onSelectShell?.(item.shell, isAppElevated || forceAdmin);
    } else if (item.kind === "explorer") {
      onOpenExplorer?.();
    } else if (item.kind === "mcp") {
      onOpenMcp?.();
    } else if (item.kind === "settings") {
      onOpenSettings?.();
    } else if (item.kind === "theme") {
      patchSettings({ themeMode: item.mode });
    } else {
      onSelectHost(item.host);
    }
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (items.length > 0) setSelectedIndex((prev) => (prev + 1) % items.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + items.length) % items.length);
      }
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
            items.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              const rowClass = `px-3 py-2 rounded-ct-md flex items-center justify-between cursor-pointer transition-colors ${
                isSelected
                  ? "bg-ct-accent-soft border border-ct-accent-border text-ct-fg"
                  : "bg-transparent border border-transparent text-ct-fg-secondary hover:bg-ct-hover"
              }`;

              if (item.kind === "shell") {
                const { shell } = item;
                return (
                  <div
                    key={item.key}
                    data-tooltip={shellAdminHint}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={(e) => activateItem(item, e.ctrlKey)}
                    className={rowClass}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="inline-flex items-center justify-center w-5 h-5 rounded-ct-xs bg-ct-subtle shrink-0">
                        <ShellIcon profile={shell} isAdmin={isAppElevated} />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold truncate text-ct-fg">
                            {shell.name}
                          </span>
                          <span className="px-1.5 py-0.5 rounded-ct-xs bg-ct-subtle text-[10px] text-ct-fg-muted">
                            {t("palette.local_shell")}
                          </span>
                        </div>
                        <div className="text-[11px] text-ct-fg-muted font-mono truncate">
                          {shell.executable}
                          {shell.args.length > 0 ? ` ${shell.args.join(" ")}` : ""}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 text-[10px] text-ct-accent-fg shrink-0">
                      <span>{t("palette.open")}</span>
                      <CornerDownLeft className="w-3 h-3" />
                    </div>
                  </div>
                );
              }

              if (item.kind === "explorer") {
                return (
                  <div
                    key={item.key}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => activateItem(item)}
                    className={rowClass}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="inline-flex items-center justify-center w-5 h-5 rounded-ct-xs bg-ct-accent-soft text-ct-accent-fg shrink-0">
                        <FolderOpen className="w-3 h-3" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold truncate text-ct-fg">
                            {t("explorer.nav_label")}
                          </span>
                          <span className="px-1.5 py-0.5 rounded-ct-xs bg-ct-subtle text-[10px] text-ct-fg-muted">
                            {t("palette.local_shell")}
                          </span>
                        </div>
                        <div className="text-[11px] text-ct-fg-muted truncate">
                          {t("palette.explorer_desc")}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 text-[10px] text-ct-accent-fg shrink-0">
                      <span>{t("palette.open")}</span>
                      <CornerDownLeft className="w-3 h-3" />
                    </div>
                  </div>
                );
              }

              if (item.kind === "mcp") {
                return (
                  <div
                    key={item.key}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => activateItem(item)}
                    className={rowClass}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="inline-flex items-center justify-center w-5 h-5 rounded-ct-xs bg-ct-accent-soft text-ct-accent-fg shrink-0">
                        <Plug className="w-3 h-3" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold truncate text-ct-fg">
                            {t("mcp.console_title")}
                          </span>
                        </div>
                        <div className="text-[11px] text-ct-fg-muted truncate">
                          {t("palette.mcp_desc")}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 text-[10px] text-ct-accent-fg shrink-0">
                      <span>{t("palette.open")}</span>
                      <CornerDownLeft className="w-3 h-3" />
                    </div>
                  </div>
                );
              }

              if (item.kind === "settings") {
                return (
                  <div
                    key={item.key}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => activateItem(item)}
                    className={rowClass}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="inline-flex items-center justify-center w-5 h-5 rounded-ct-xs bg-ct-accent-soft text-ct-accent-fg shrink-0">
                        <Settings className="w-3 h-3" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold truncate text-ct-fg">
                            {t("settings.title")}
                          </span>
                          <span className="px-1.5 py-0.5 rounded-ct-xs bg-ct-subtle text-[10px] text-ct-fg-muted font-mono">
                            {settingsShortcut}
                          </span>
                        </div>
                        <div className="text-[11px] text-ct-fg-muted truncate">
                          {t("palette.settings_desc")}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 text-[10px] text-ct-accent-fg shrink-0">
                      <span>{t("palette.open")}</span>
                      <CornerDownLeft className="w-3 h-3" />
                    </div>
                  </div>
                );
              }

              if (item.kind === "theme") {
                const isCurrent = currentThemeMode === item.mode;
                const ThemeIcon =
                  item.mode === "light"
                    ? Sun
                    : item.mode === "dark"
                      ? Moon
                      : Monitor;
                return (
                  <div
                    key={item.key}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => activateItem(item)}
                    className={rowClass}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="inline-flex items-center justify-center w-5 h-5 rounded-ct-xs bg-ct-accent-soft text-ct-accent-fg shrink-0">
                        <ThemeIcon className="w-3 h-3" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold truncate text-ct-fg">
                            {item.label}
                          </span>
                          {isCurrent && (
                            <span className="px-1.5 py-0.5 rounded-ct-xs bg-ct-success-soft border border-ct-success-border text-[10px] text-ct-success-fg">
                              {t("palette.active_badge")}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-ct-fg-muted truncate">
                          {t("palette.theme_desc")}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 text-[10px] text-ct-accent-fg shrink-0">
                      <span>{t("palette.apply")}</span>
                      <CornerDownLeft className="w-3 h-3" />
                    </div>
                  </div>
                );
              }

              const { host } = item;
              return (
                <div
                  key={item.key}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => activateItem(item)}
                  className={rowClass}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`inline-flex items-center justify-center w-5 h-5 rounded-ct-xs shrink-0 ${
                        host.auth_method === "SSH_KEY"
                          ? "bg-ct-success-soft text-ct-success-fg"
                          : "bg-ct-warning-soft text-ct-warning-fg"
                      }`}
                    >
                      {host.auth_method === "SSH_KEY" ? (
                        <KeyRound className="w-3 h-3" />
                      ) : (
                        <Lock className="w-3 h-3" />
                      )}
                    </span>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold truncate text-ct-fg">
                          {host.alias}
                        </span>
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
                      </div>
                      <div className="text-[11px] text-ct-fg-muted font-mono truncate">
                        {host.username}@{host.host}:{host.port}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 text-[10px] shrink-0">
                    {onOpenSftp && (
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
                    )}
                    <div className="flex items-center gap-1 text-ct-accent-fg">
                      <span>{t("palette.connect")}</span>
                      <CornerDownLeft className="w-3 h-3" />
                    </div>
                  </div>
                </div>
              );
            })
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
