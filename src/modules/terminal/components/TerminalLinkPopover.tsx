import React, { useEffect, useRef, useState } from "react";
import { ExternalLink, FolderSync, Settings } from "lucide-react";
import { UI_Z_INDEX } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import {
  CopyButton,
  IconButton,
  MenuItemButton,
  PathDisplay,
  useIsomorphicLayoutEffect,
} from "@/shared/ui";

export type TranslateFn = (key: string, params?: Record<string, string | number>) => string;

export interface TerminalLinkPopoverAction {
  id: string;
  label: string;
  icon?: React.ReactNode;
  keycaps?: string[];
  onSelect: () => void;
}

export interface TerminalLinkPopoverState {
  x: number;
  y: number;
  target: string;
  pathKind?: "local" | "remote";
  locationSuffix?: string;
  copyText: string;
  actions: TerminalLinkPopoverAction[];
}

interface TerminalLinkPopoverKeycapsOpts {
  primaryKeycaps?: string[];
  externalKeycaps?: string[];
}

export type BuildTerminalLinkPopoverActionsOpts = TerminalLinkPopoverKeycapsOpts &
  (
    | {
        kind: "url";
        t: TranslateFn;
        onOpenBrowser: () => void;
      }
    | {
        kind: "local_file";
        t: TranslateFn;
        onOpenCoreTermEditor: () => void;
        onOpenDefaultApp: () => void;
        onRevealInExplorer: () => void;
      }
    | {
        kind: "local_dir";
        t: TranslateFn;
        onOpenCoreTermExplorer: () => void;
        onRevealInExplorer: () => void;
      }
    | {
        kind: "remote_file";
        t: TranslateFn;
        onOpenRemoteEditor: () => void;
        onOpenSftpPanel: () => void;
      }
    | {
        kind: "remote_dir";
        t: TranslateFn;
        onOpenSftpPanel: () => void;
      }
  );

export function buildTerminalLinkPopoverActions(
  opts: BuildTerminalLinkPopoverActionsOpts
): TerminalLinkPopoverAction[] {
  const { t } = opts;
  const primaryKeycaps = opts.primaryKeycaps ?? ["Ctrl", "Click"];
  const externalKeycaps = opts.externalKeycaps ?? ["Ctrl", "Shift", "Click"];

  switch (opts.kind) {
    case "url":
      return [
        {
          id: "open-url",
          label: t("terminal.link_open_url"),
          icon: <ExternalLink className="h-3.5 w-3.5 text-ct-fg-muted" />,
          keycaps: primaryKeycaps,
          onSelect: opts.onOpenBrowser,
        },
      ];
    case "local_file":
      return [
        {
          id: "open-file",
          label: t("terminal.link_open_file"),
          keycaps: primaryKeycaps,
          onSelect: opts.onOpenCoreTermEditor,
        },
        {
          id: "open-default-app",
          label: t("terminal.link_open_default_app"),
          keycaps: externalKeycaps,
          onSelect: opts.onOpenDefaultApp,
        },
        {
          id: "reveal-explorer",
          label: t("terminal.link_reveal_explorer"),
          icon: <ExternalLink className="h-3.5 w-3.5 text-ct-fg-muted" />,
          onSelect: opts.onRevealInExplorer,
        },
      ];
    case "local_dir":
      return [
        {
          id: "open-folder",
          label: t("terminal.link_open_folder"),
          keycaps: primaryKeycaps,
          onSelect: opts.onOpenCoreTermExplorer,
        },
        {
          id: "reveal-explorer",
          label: t("terminal.link_reveal_explorer"),
          icon: <ExternalLink className="h-3.5 w-3.5 text-ct-fg-muted" />,
          keycaps: externalKeycaps,
          onSelect: opts.onRevealInExplorer,
        },
      ];
    case "remote_file":
      return [
        {
          id: "open-file",
          label: t("terminal.link_open_file"),
          keycaps: primaryKeycaps,
          onSelect: opts.onOpenRemoteEditor,
        },
        {
          id: "reveal-sftp",
          label: t("terminal.link_reveal_sftp"),
          icon: <FolderSync className="h-3.5 w-3.5 text-ct-fg-muted" />,
          keycaps: externalKeycaps,
          onSelect: opts.onOpenSftpPanel,
        },
      ];
    case "remote_dir":
      return [
        {
          id: "open-folder-sftp",
          label: t("terminal.link_open_folder_sftp"),
          icon: <FolderSync className="h-3.5 w-3.5 text-ct-fg-muted" />,
          keycaps: primaryKeycaps,
          onSelect: opts.onOpenSftpPanel,
        },
      ];
  }
}

function clampPopoverPosition(
  rawX: number,
  rawY: number,
  width: number,
  height: number
): { left: number; top: number } {
  const pad = 8;
  const offsetY = 8;
  const fitsBelow = rawY + offsetY + height + pad <= window.innerHeight;
  const preferredTop = fitsBelow ? rawY + offsetY : rawY - height - offsetY;
  return {
    left: Math.max(pad, Math.min(rawX, window.innerWidth - width - pad)),
    top: Math.max(pad, Math.min(preferredTop, window.innerHeight - height - pad)),
  };
}

interface TerminalLinkPopoverProps {
  popover: TerminalLinkPopoverState;
  onClose: () => void;
  onOpenSettings: () => void;
}

export const TerminalLinkPopover: React.FC<TerminalLinkPopoverProps> = ({
  popover,
  onClose,
  onOpenSettings,
}) => {
  const { t } = useI18n();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number }>({
    left: popover.x,
    top: popover.y + 8,
  });

  useIsomorphicLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setCoords(clampPopoverPosition(popover.x, popover.y, rect.width, rect.height));
  }, [popover.x, popover.y, popover.actions.length, popover.target, popover.locationSuffix]);

  useEffect(() => {
    const armClickSwallow = () => {
      const swallowClick = (ev: MouseEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      const disarm = () => {
        window.setTimeout(() => {
          window.removeEventListener("click", swallowClick, true);
        }, 50);
      };
      window.addEventListener("click", swallowClick, true);
      window.addEventListener("pointerup", disarm, { capture: true, once: true });
      window.addEventListener("pointercancel", disarm, { capture: true, once: true });
      window.addEventListener("blur", disarm, { once: true });
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!cardRef.current?.contains(target)) {
        if (e.button === 0) {
          e.preventDefault();
          e.stopPropagation();
          armClickSwallow();
        }
        onClose();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };

    const onBlur = () => onClose();

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [onClose]);

  return (
    <div
      ref={cardRef}
      style={{ left: coords.left, top: coords.top }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      className={`fixed ${UI_Z_INDEX.contextMenu} w-[396px] max-w-[calc(100vw-16px)] rounded-ct-xl border border-ct-border bg-ct-elevated/95 backdrop-blur-md shadow-ct-popover text-xs select-none animate-menu-in overflow-hidden`}
    >
      <div className="flex items-start justify-between gap-2 border-b border-ct-border-subtle px-3 py-2.5">
        {popover.pathKind ? (
          <div className="min-w-0 flex-1 py-0.5">
            <PathDisplay
              path={popover.target}
              kind={popover.pathKind}
              suffix={popover.locationSuffix}
              variant="inline"
              copyable={false}
              tooltipPlacement="top"
              className="text-[11px] leading-snug text-ct-fg-muted"
            />
          </div>
        ) : (
          <div
            className="min-w-0 flex-1 break-all font-mono text-[11px] leading-snug text-ct-fg-muted line-clamp-3"
            title={popover.target}
          >
            {popover.target}
          </div>
        )}
        <div className="flex shrink-0 items-center gap-0.5">
          <CopyButton
            iconOnly
            size="2xs"
            text={popover.copyText}
            title={t("common.copy")}
          />
          <IconButton
            size="xs"
            bordered={false}
            tone="neutral"
            title={t("terminal.link_settings_tooltip")}
            icon={<Settings className="h-3.5 w-3.5" />}
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
          />
        </div>
      </div>

      <div className="p-1.5 space-y-0.5">
        {popover.actions.map((action) => (
          <MenuItemButton
            key={action.id}
            onClick={() => {
              onClose();
              action.onSelect();
            }}
            className="gap-4"
          >
            <span className="flex min-w-0 items-center gap-2">
              {action.icon && (
                <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                  {action.icon}
                </span>
              )}
              <span className="truncate font-medium">{action.label}</span>
            </span>
            {action.keycaps && action.keycaps.length > 0 && (
              <span className="flex shrink-0 items-center gap-1">
                {action.keycaps.map((cap, idx) => (
                  <React.Fragment key={cap}>
                    {idx > 0 && (
                      <span className="text-[10px] text-ct-fg-subtle">+</span>
                    )}
                    <kbd className="inline-flex items-center justify-center rounded-ct-xs border border-ct-border bg-ct-subtle px-1.5 py-0.5 font-mono text-[10px] leading-none text-ct-fg-muted">
                      {cap}
                    </kbd>
                  </React.Fragment>
                ))}
              </span>
            )}
          </MenuItemButton>
        ))}
      </div>
    </div>
  );
};
