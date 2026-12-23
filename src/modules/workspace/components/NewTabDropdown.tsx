import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  FolderOpen,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Server,
  Settings as SettingsIcon,
} from "lucide-react";
import { UI_Z_INDEX } from "@/shared/defaults";
import {
  Button,
  IconButton,
  MenuItemButton,
  PopoverMenu,
  useTooltipSlot,
} from "@/shared/ui";
import { useI18n } from "@/shared/i18n";
import { getShortcutChord } from "@/shared/utils/shortcuts";
import type { HostProfileSummaryDto } from "@/modules/hosts";
import { useSettingsStore } from "@/modules/settings/useSettingsStore";
import type { SettingsCategoryId, ShellProfile } from "@/shared/types/ipc";
import { ShellIcon } from "./ShellIcon";

interface NewTabDropdownProps {
  isAppElevated: boolean;
  isModalOpen: boolean;
  isContextMenuOpen?: boolean;
  shellProfiles: ShellProfile[];
  defaultShellProfile: ShellProfile | null;
  profiles: HostProfileSummaryDto[];
  onNewTab: (opts?: { profile?: ShellProfile; asAdmin?: boolean }) => void;
  onRescan?: () => Promise<void> | void;
  onConnectProfile: (host: HostProfileSummaryDto) => void;
  onCreateNewHost: () => void;
  onOpenExplorer?: () => void;
  onOpenMcp?: () => void;
  onOpenPalette: () => void;
  onOpenSettings: (section?: SettingsCategoryId) => void;
}

export const NewTabDropdown: React.FC<NewTabDropdownProps> = ({
  isAppElevated,
  isModalOpen,
  isContextMenuOpen = false,
  shellProfiles,
  defaultShellProfile,
  profiles,
  onNewTab,
  onRescan,
  onConnectProfile,
  onCreateNewHost,
  onOpenExplorer,
  onOpenMcp,
  onOpenPalette,
  onOpenSettings,
}) => {
  const { t } = useI18n();
  const keybindings = useSettingsStore((s) => s.settings.keybindings);
  const newTabShortcut = getShortcutChord("newTab", keybindings);
  const paletteShortcut = getShortcutChord("commandPalette", keybindings);
  const settingsShortcut = getShortcutChord("openSettings", keybindings);
  const [isOpen, setIsOpen] = useState(false);
  const [menuLeft, setMenuLeft] = useState(120);
  const anchorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isModalOpen || isContextMenuOpen) {
      setIsOpen(false);
    }
  }, [isModalOpen, isContextMenuOpen]);

  const toggleMenu = () => {
    setIsOpen((prev) => {
      const next = !prev;
      if (next && anchorRef.current) {
        const rect = anchorRef.current.getBoundingClientRect();
        setMenuLeft(Math.max(8, Math.min(rect.left, window.innerWidth - 290)));
      }
      return next;
    });
  };

  const displayShells =
    shellProfiles.length > 0
      ? shellProfiles
      : defaultShellProfile
        ? [defaultShellProfile]
        : [];

  const adminHint = isAppElevated
    ? t("app.running_admin_hint")
    : t("app.ctrl_admin_hint");

  const plusTipContent = useMemo(
    () =>
      defaultShellProfile ? (
        <div className="whitespace-nowrap">
          <div className="flex items-center justify-between gap-3">
            <span className="font-medium text-ct-fg">
              {t("app.new_tab_tooltip", { name: defaultShellProfile.name })}
            </span>
            <span className="text-[10px] font-mono text-ct-fg-muted">
              {newTabShortcut}
            </span>
          </div>
          <div className="text-[10px] italic text-ct-fg-muted">{adminHint}</div>
        </div>
      ) : (
        <div className="whitespace-nowrap font-medium text-ct-warning-fg">
          {t("app.no_shell_hint")}
        </div>
      ),
    [defaultShellProfile, newTabShortcut, adminHint, t]
  );

  const plusTipProps = useTooltipSlot(plusTipContent, {
    placement: "bottom",
    disabled: isOpen || isModalOpen || isContextMenuOpen,
  });

  return (
    <div
      ref={anchorRef}
      className={`relative flex items-center shrink-0 transition-opacity ${
        isModalOpen ? "opacity-45 pointer-events-none" : ""
      }`}
    >
      <div className="flex items-center h-6 rounded-ct-sm overflow-hidden border border-ct-border bg-ct-surface/75 hover:bg-ct-surface transition-colors">
        <IconButton
          size="sm"
          {...plusTipProps}
          onClick={(e) => {
            setIsOpen(false);
            if (!defaultShellProfile) {
              onOpenSettings("shells");
              return;
            }
            onNewTab({
              profile: defaultShellProfile,
              asAdmin: isAppElevated || e.ctrlKey,
            });
          }}
          aria-label={
            defaultShellProfile
              ? `${t("app.new_tab_tooltip", { name: defaultShellProfile.name })} (${newTabShortcut}) — ${adminHint}`
              : t("app.no_shell_hint")
          }
          icon={<Plus className="w-3.5 h-3.5" />}
          className="h-6 w-6 rounded-none border-0"
        />
        <Button
          variant="ghost"
          size="xs"
          tabIndex={-1}
          onClick={toggleMenu}
          title={!isOpen && !isModalOpen && !isContextMenuOpen ? t("app.new_tab_menu") : undefined}
          data-tooltip-placement="bottom"
          aria-label={t("app.new_tab_menu")}
          className="h-6 px-1 rounded-none border-0 border-l border-ct-border"
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </Button>
      </div>

      <PopoverMenu
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        anchorRef={anchorRef}
        style={{ left: menuLeft }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        className={`fixed top-9 mt-0.5 min-w-[240px] max-w-[300px] py-1.5 rounded-ct-xl bg-ct-elevated/95 backdrop-blur-md border border-ct-border shadow-ct-popover text-xs ${UI_Z_INDEX.popover}`}
      >
        <div className="px-3 py-1 flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ct-fg-subtle">
            {t("app.local_shells")}
          </span>
          {onRescan && (
            <IconButton
              size="xs"
              tone="accent"
              title={t("app.rescan")}
              onClick={() => onRescan()}
              icon={<RefreshCw className="w-3 h-3" />}
            />
          )}
        </div>

        <div className="max-h-56 overflow-y-auto space-y-0.5 pl-1.5 pr-[1px]">
          {displayShells.length === 0 ? (
            <div className="px-2 py-2 space-y-1.5 text-[11px]">
              <div className="text-ct-fg-muted">{t("app.no_shells")}</div>
              <MenuItemButton
                tone="accent"
                onClick={() => {
                  setIsOpen(false);
                  onOpenSettings("shells");
                }}
              >
                <span className="flex items-center gap-2">
                  <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("app.add_shell")}</span>
                </span>
              </MenuItemButton>
            </div>
          ) : (
            displayShells.map((shell) => {
              const isDefault = shell.id === defaultShellProfile?.id;
              return (
                <MenuItemButton
                  key={shell.id}
                  data-tooltip={adminHint}
                  onClick={(e) => {
                    setIsOpen(false);
                    onNewTab({ profile: shell, asAdmin: isAppElevated || e.ctrlKey });
                  }}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <ShellIcon profile={shell} isAdmin={isAppElevated} />
                    <span className="truncate font-medium">{shell.name}</span>
                  </span>
                  {isDefault && (
                    <span className="flex items-center gap-1.5 shrink-0">
                      <span className="px-1.5 py-0.5 rounded-ct-xs bg-ct-accent-soft text-[9px] font-medium leading-none text-ct-accent-fg">
                        {t("app.default_badge")}
                      </span>
                      <span className="text-[10px] font-mono text-ct-fg-subtle">
                        {newTabShortcut}
                      </span>
                    </span>
                  )}
                </MenuItemButton>
              );
            })
          )}
        </div>

        {profiles.length > 0 && (
          <>
            <div className="my-1.5 border-t border-ct-border-subtle" />
            <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-ct-fg-subtle">
              {t("ctx.saved_hosts")}
            </div>
            <div className="max-h-48 overflow-y-auto space-y-0.5 pl-1.5 pr-[1px]">
              {profiles.slice(0, 12).map((p) => (
                <MenuItemButton
                  key={p.id}
                  onClick={() => {
                    setIsOpen(false);
                    onConnectProfile(p);
                  }}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Server className="w-3 h-3 text-ct-success-fg shrink-0" />
                    <span className="truncate font-medium">{p.alias}</span>
                  </span>
                  <span className="text-[10px] font-mono text-ct-fg-subtle truncate max-w-[95px]">
                    {p.host}
                  </span>
                </MenuItemButton>
              ))}
            </div>
          </>
        )}

        <div className="my-1.5 border-t border-ct-border-subtle" />
        <div className="px-1.5 space-y-0.5">
          <MenuItemButton
            onClick={() => {
              setIsOpen(false);
              onCreateNewHost();
            }}
            className="text-ct-accent-fg"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate font-medium">{t("ctx.new_connection")}</span>
            </span>
          </MenuItemButton>
        </div>

        <div className="my-1.5 border-t border-ct-border-subtle" />
        <div className="px-1.5 space-y-0.5">
          {onOpenExplorer && (
            <MenuItemButton
              onClick={() => {
                setIsOpen(false);
                onOpenExplorer();
              }}
            >
              <span className="flex items-center gap-2 min-w-0">
                <FolderOpen className="w-3.5 h-3.5 text-ct-accent-fg shrink-0" />
                <span className="truncate font-medium">{t("explorer.nav_label")}</span>
              </span>
            </MenuItemButton>
          )}

          {onOpenMcp && (
            <MenuItemButton
              onClick={() => {
                setIsOpen(false);
                onOpenMcp();
              }}
            >
              <span className="flex items-center gap-2 min-w-0">
                <Plug className="w-3.5 h-3.5 text-ct-accent-fg shrink-0" />
                <span className="truncate font-medium">{t("mcp.console_title")}</span>
              </span>
            </MenuItemButton>
          )}

          <MenuItemButton
            onClick={() => {
              setIsOpen(false);
              onOpenPalette();
            }}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Search className="w-3.5 h-3.5 text-ct-accent-fg shrink-0" />
              <span className="truncate font-medium">{t("ctx.quick_jump")}</span>
            </span>
            <span className="text-[10px] font-mono text-ct-fg-subtle shrink-0">
              {paletteShortcut}
            </span>
          </MenuItemButton>

          <MenuItemButton
            onClick={() => {
              setIsOpen(false);
              onOpenSettings();
            }}
          >
            <span className="flex items-center gap-2 min-w-0">
              <SettingsIcon className="w-3.5 h-3.5 text-ct-fg-secondary shrink-0" />
              <span className="truncate font-medium">{t("ctx.settings")}</span>
            </span>
            <span className="text-[10px] font-mono text-ct-fg-subtle shrink-0">
              {settingsShortcut}
            </span>
          </MenuItemButton>
        </div>
      </PopoverMenu>
    </div>
  );
};
