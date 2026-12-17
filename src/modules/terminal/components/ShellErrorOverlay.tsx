import React from "react";
import {
  AlertCircle,
  FolderOpen,
  RefreshCw,
  RotateCw,
  Server,
  Settings,
  Terminal as TerminalIcon,
} from "lucide-react";
import { UI_Z_INDEX } from "@/shared/defaults";
import type { ShellProfile, TerminalTabItem } from "@/shared/types/ipc";
import { useI18n } from "@/shared/i18n";
import { Button } from "@/shared/ui";
import { formatLocalizedError } from "@/shared/utils/formatError";

interface ShellErrorOverlayProps {
  tab: TerminalTabItem;
  availableShells: ShellProfile[];
  onSwitchShell?: (tabId: string, profile: ShellProfile) => void;
  onPickShell?: (tabId: string) => Promise<void> | void;
  onRescan?: (tabId: string) => Promise<void> | void;
  onOpenSettings?: () => void;
  onOpenSsh?: () => void;
  onReconnect: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}

export const ShellErrorOverlay: React.FC<ShellErrorOverlayProps> = ({
  tab,
  availableShells,
  onSwitchShell,
  onPickShell,
  onRescan,
  onOpenSettings,
  onOpenSsh,
  onReconnect,
  onContextMenu,
}) => {
  const { t } = useI18n();

  const altShells = availableShells
    .filter((s) => s.id !== tab.shellProfile?.id)
    .slice(0, 2);

  return (
    <div
      onContextMenu={onContextMenu}
      className={`absolute inset-0 ${UI_Z_INDEX.overlay} flex items-center justify-center p-4 bg-ct-backdrop backdrop-blur-sm select-none`}
    >
      <div className="w-full max-w-md rounded-ct-xl border border-ct-border bg-ct-surface p-5 shadow-ct-modal space-y-3.5 text-xs">
        <div className="flex items-start gap-2.5">
          <AlertCircle className="w-5 h-5 text-ct-danger-fg shrink-0 mt-0.5" />
          <div className="space-y-1 min-w-0">
            <h3 className="text-sm font-semibold text-ct-fg">
              {t("terminal.shell_err_title")}
            </h3>
            {tab.errorMessage && (
              <p className="text-[11px] font-mono text-ct-danger-fg break-words select-text">
                {formatLocalizedError(tab.errorMessage, t)}
              </p>
            )}
            <p className="text-ct-fg-muted leading-relaxed">
              {t("terminal.shell_err_desc")}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {onPickShell && (
            <Button
              variant="primary"
              size="sm"
              leftIcon={<FolderOpen className="w-3.5 h-3.5" />}
              onClick={() => onPickShell(tab.tabId)}
            >
              {t("terminal.pick_shell")}
            </Button>
          )}

          {onSwitchShell &&
            altShells.map((alt) => (
              <Button
                key={alt.id}
                variant="outline"
                size="sm"
                className="text-ct-success-fg border-ct-success-border hover:bg-ct-success-soft"
                leftIcon={<TerminalIcon className="w-3.5 h-3.5" />}
                onClick={() => onSwitchShell(tab.tabId, alt)}
              >
                {t("terminal.switch_shell", { name: alt.name })}
              </Button>
            ))}

          {onRescan && (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={() => onRescan(tab.tabId)}
            >
              {t("app.rescan")}
            </Button>
          )}

          {onOpenSettings && (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Settings className="w-3.5 h-3.5" />}
              onClick={onOpenSettings}
            >
              {t("terminal.shell_settings")}
            </Button>
          )}

          {onOpenSsh && (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Server className="w-3.5 h-3.5 text-ct-success-fg" />}
              onClick={onOpenSsh}
            >
              {t("terminal.ssh_list")}
            </Button>
          )}

          {tab.shellProfile && (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RotateCw className="w-3.5 h-3.5" />}
              onClick={onReconnect}
            >
              {t("session.reconnect")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};
