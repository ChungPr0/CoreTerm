import {
  Copy,
  CornerDownLeft,
  Hash,
  RefreshCw,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  appendFileSurfaceFooterItems,
  buildReconnectBannerMenu,
} from "@/modules/files";
import type { ContextMenuEntry } from "@/shared/ui";
import type { EditorLineEnding } from "../types";
import {
  appendFileAndSessionItems,
  appendSearchItems,
  appendViewItems,
  type BuildEditorContextItemsOpts,
} from "./editorMenus";

export type BuildEditorToolbarMenuOpts = Omit<
  BuildEditorContextItemsOpts,
  "hasSelection" | "onCut" | "onCopy" | "onPaste" | "onSelectAll"
> &
  Partial<
    Pick<
      BuildEditorContextItemsOpts,
      "hasSelection" | "onCut" | "onCopy" | "onPaste" | "onSelectAll"
    >
  >;

export interface BuildEditorStatusBarMenuOpts {
  t: (key: string, params?: Record<string, string | number>) => string;
  editorReady: boolean;
  readonly: boolean;
  fileReadonly?: boolean;
  isRemote?: boolean;
  wordWrap: boolean;
  eol: EditorLineEnding;
  zoomPercent: number;
  canZoomIn: boolean;
  canZoomOut: boolean;
  onGotoLine: () => void;
  onToggleEol: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onToggleWordWrap: () => void;
  onToggleReadonly: () => void;
  onCopyPath: () => void;
  onOpenSettings?: () => void;
  onClose?: () => void;
}

export interface BuildEditorBannerMenuOpts {
  t: (key: string, params?: Record<string, string | number>) => string;
  selectedText: string;
  isConnecting: boolean;
  reloadDisabled: boolean;
  onCopy: (text: string) => void;
  onReconnect: () => void;
  onReload: () => void;
  onOpenSettings?: () => void;
  onClose?: () => void;
}

export function buildEditorToolbarMenu({
  t,
  editorReady = true,
  readonly,
  fileReadonly = false,
  isDirty,
  saving = false,
  loading = false,
  retrying = false,
  connecting = false,
  isRemoteConnecting = false,
  wordWrap = false,
  eol,
  isRemote,
  isDisconnected,
  onFind,
  onReplace,
  onGotoLine,
  onToggleWordWrap,
  onToggleReadonly,
  onToggleEol,
  onSave,
  onReload,
  onReconnect,
  onCopyPath,
  onOpenSshTab,
  onOpenSftpTab,
  onOpenSettings,
  onClose,
}: BuildEditorToolbarMenuOpts): ContextMenuEntry[] {
  const items: ContextMenuEntry[] = [];

  appendFileAndSessionItems(items, {
    t,
    editorReady,
    readonly,
    isDirty,
    saving,
    loading,
    retrying,
    connecting,
    isRemoteConnecting,
    isRemote,
    isDisconnected,
    onSave,
    onReload,
    onReconnect,
    onCopyPath,
    onOpenSshTab,
    onOpenSftpTab,
  });

  items.push({ type: "separator", id: "sep-toolbar-search" });
  appendSearchItems(items, {
    t,
    editorReady,
    readonly,
    onFind,
    onReplace,
    onGotoLine,
  });

  if (onToggleWordWrap || onToggleReadonly || (onToggleEol && eol)) {
    items.push({ type: "separator", id: "sep-toolbar-view" });
    appendViewItems(items, {
      t,
      editorReady,
      readonly,
      fileReadonly,
      isRemote,
      isDisconnected,
      wordWrap,
      eol,
      onToggleWordWrap,
      onToggleReadonly,
      onToggleEol,
      idPrefix: "editor",
    });
  }

  appendFileSurfaceFooterItems(items, {
    t,
    idPrefix: "editor",
    sepId: "sep-toolbar-close",
    onOpenSettings,
    onClose,
  });

  return items;
}

export function buildEditorStatusBarMenu({
  t,
  editorReady,
  readonly,
  fileReadonly = false,
  isRemote = false,
  wordWrap,
  eol,
  zoomPercent,
  canZoomIn,
  canZoomOut,
  onGotoLine,
  onToggleEol,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onToggleWordWrap,
  onToggleReadonly,
  onCopyPath,
  onOpenSettings,
  onClose,
}: BuildEditorStatusBarMenuOpts): ContextMenuEntry[] {
  const items: ContextMenuEntry[] = [
    {
      id: "status-goto",
      label: t("editor.goto_line_title"),
      icon: <Hash className="h-3.5 w-3.5" />,
      shortcut: "Ctrl+G",
      disabled: !editorReady,
      onSelect: onGotoLine,
    },
    {
      id: "status-eol",
      label: t("editor.toggle_eol"),
      icon: <CornerDownLeft className="h-3.5 w-3.5" />,
      badge: { text: eol, active: false },
      disabled: !editorReady || readonly,
      onSelect: onToggleEol,
    },
    { type: "separator", id: "sep-status-zoom" },
    {
      id: "status-zoom-in",
      label: t("ctx.zoom_in"),
      icon: <ZoomIn className="h-3.5 w-3.5" />,
      shortcut: "Ctrl+=",
      disabled: !canZoomIn,
      onSelect: onZoomIn,
    },
    {
      id: "status-zoom-out",
      label: t("ctx.zoom_out"),
      icon: <ZoomOut className="h-3.5 w-3.5" />,
      shortcut: "Ctrl+-",
      disabled: !canZoomOut,
      onSelect: onZoomOut,
    },
    {
      id: "status-zoom-reset",
      label: t("ctx.zoom_reset"),
      icon: <RotateCcw className="h-3.5 w-3.5" />,
      shortcut: "Ctrl+0",
      badge: { text: `${zoomPercent}%`, active: zoomPercent !== 100 },
      disabled: zoomPercent === 100,
      onSelect: onZoomReset,
    },
    { type: "separator", id: "sep-status-view" },
  ];

  appendViewItems(items, {
    t,
    editorReady,
    readonly,
    fileReadonly,
    isRemote,
    wordWrap,
    onToggleWordWrap,
    onToggleReadonly,
    idPrefix: "status",
  });

  items.push(
    { type: "separator", id: "sep-status-file" },
    {
      id: "status-copy-path",
      label: t("ctx.sftp_copy_path"),
      icon: <Copy className="h-3.5 w-3.5" />,
      onSelect: onCopyPath,
    }
  );

  appendFileSurfaceFooterItems(items, {
    t,
    idPrefix: "status",
    sepId: "sep-status-close",
    onOpenSettings,
    onClose,
    omitSeparator: true,
  });

  return items;
}

export function buildEditorBannerMenu({
  t,
  selectedText,
  isConnecting,
  reloadDisabled,
  onCopy,
  onReconnect,
  onReload,
  onOpenSettings,
  onClose,
}: BuildEditorBannerMenuOpts): ContextMenuEntry[] {
  return buildReconnectBannerMenu({
    t,
    idPrefix: "editor-banner",
    selectedText,
    isConnecting,
    extraItems: [
      {
        id: "editor-banner-reload",
        label: t("editor.reload"),
        icon: <RefreshCw className="h-3.5 w-3.5" />,
        disabled: reloadDisabled,
        onSelect: onReload,
      },
    ],
    onCopy,
    onReconnect,
    onOpenSettings,
    onClose,
  });
}
