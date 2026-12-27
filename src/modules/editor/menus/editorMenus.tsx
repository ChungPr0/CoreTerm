import {
  Clipboard,
  ClipboardCopy,
  Copy,
  CornerDownLeft,
  Hash,
  Lock,
  LockOpen,
  RefreshCw,
  Replace,
  RotateCw,
  Save,
  Scissors,
  Search,
  TextSelect,
  WrapText,
} from "lucide-react";
import {
  appendFileSurfaceFooterItems,
  menuStateBadge,
} from "@/modules/files";
import {
  buildOpenSftpMenuEntry,
  buildOpenSshMenuEntry,
} from "@/modules/workspace";
import type { ContextMenuEntry } from "@/shared/ui";
import type { EditorLineEnding } from "../types";

export {
  buildEditorBannerMenu,
  buildEditorStatusBarMenu,
  buildEditorToolbarMenu,
  type BuildEditorBannerMenuOpts,
  type BuildEditorStatusBarMenuOpts,
  type BuildEditorToolbarMenuOpts,
} from "./editorChromeMenus";

export interface BuildEditorContextItemsOpts {
  t: (key: string, params?: Record<string, string | number>) => string;
  editorReady?: boolean;
  hasSelection: boolean;
  readonly: boolean;
  fileReadonly?: boolean;
  isDirty: boolean;
  saving?: boolean;
  loading?: boolean;
  retrying?: boolean;
  connecting?: boolean;
  isRemoteConnecting?: boolean;
  wordWrap?: boolean;
  eol?: EditorLineEnding;
  isRemote: boolean;
  isDisconnected: boolean;
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onSelectAll: () => void;
  onFind: () => void;
  onReplace?: () => void;
  onGotoLine: () => void;
  onToggleWordWrap?: () => void;
  onToggleReadonly?: () => void;
  onToggleEol?: () => void;
  onSave: () => void;
  onReload: () => void;
  onReconnect?: () => void;
  onCopyPath: () => void;
  onOpenSshTab?: () => void;
  onOpenSftpTab?: () => void;
  onOpenSettings?: () => void;
  onClose?: () => void;
}

export function appendSearchItems(
  items: ContextMenuEntry[],
  opts: {
    t: BuildEditorContextItemsOpts["t"];
    editorReady: boolean;
    readonly: boolean;
    onFind: () => void;
    onReplace?: () => void;
    onGotoLine: () => void;
  }
) {
  items.push({
    id: "editor-find",
    label: opts.t("ctx.find"),
    icon: <Search className="h-3.5 w-3.5 text-ct-accent-fg" />,
    shortcut: "Ctrl+F",
    disabled: !opts.editorReady,
    onSelect: opts.onFind,
  });

  if (opts.onReplace) {
    items.push({
      id: "editor-replace",
      label: opts.t("ctx.replace"),
      icon: <Replace className="h-3.5 w-3.5 text-ct-accent-fg" />,
      shortcut: "Ctrl+H",
      disabled: !opts.editorReady || opts.readonly,
      onSelect: opts.onReplace,
    });
  }

  items.push({
    id: "editor-goto",
    label: opts.t("editor.goto_line_title"),
    icon: <Hash className="h-3.5 w-3.5" />,
    shortcut: "Ctrl+G",
    disabled: !opts.editorReady,
    onSelect: opts.onGotoLine,
  });
}

export function appendViewItems(
  items: ContextMenuEntry[],
  opts: {
    t: BuildEditorContextItemsOpts["t"];
    editorReady: boolean;
    readonly: boolean;
    fileReadonly: boolean;
    isRemote?: boolean;
    isDisconnected?: boolean;
    wordWrap: boolean;
    eol?: EditorLineEnding;
    onToggleWordWrap?: () => void;
    onToggleReadonly?: () => void;
    onToggleEol?: () => void;
    idPrefix: "editor" | "status";
  }
) {
  if (opts.onToggleWordWrap) {
    items.push({
      id: `${opts.idPrefix}-word-wrap`,
      label: opts.t("editor.word_wrap"),
      icon: <WrapText className="h-3.5 w-3.5" />,
      badge: menuStateBadge(opts.wordWrap, opts.t),
      disabled: !opts.editorReady,
      onSelect: opts.onToggleWordWrap,
    });
  }

  if (opts.onToggleReadonly) {
    // Remote readonly files allow clicking unlock-with-sudo while online, but remain disabled when offline or local.
    const canUnlockWithSudo = opts.fileReadonly && Boolean(opts.isRemote) && !opts.isDisconnected;
    items.push({
      id: `${opts.idPrefix}-readonly`,
      label: canUnlockWithSudo
        ? opts.t("editor.unlock_with_sudo")
        : opts.readonly
          ? opts.t("editor.unlock_edit")
          : opts.t("editor.lock_readonly"),
      icon: opts.readonly ? (
        <Lock className="h-3.5 w-3.5 text-ct-danger-fg" />
      ) : (
        <LockOpen className="h-3.5 w-3.5" />
      ),
      disabled: !opts.editorReady || (opts.fileReadonly && !canUnlockWithSudo),
      onSelect: opts.onToggleReadonly,
    });
  }

  if (opts.onToggleEol && opts.eol && opts.idPrefix === "editor") {
    items.push({
      id: "editor-eol",
      label: opts.t("editor.toggle_eol"),
      icon: <CornerDownLeft className="h-3.5 w-3.5" />,
      badge: { text: opts.eol, active: false },
      disabled: !opts.editorReady || opts.readonly,
      onSelect: opts.onToggleEol,
    });
  }
}

export function appendFileAndSessionItems(
  items: ContextMenuEntry[],
  opts: {
    t: BuildEditorContextItemsOpts["t"];
    editorReady: boolean;
    readonly: boolean;
    isDirty: boolean;
    saving: boolean;
    loading: boolean;
    retrying: boolean;
    connecting: boolean;
    isRemoteConnecting: boolean;
    isRemote: boolean;
    isDisconnected: boolean;
    onSave: () => void;
    onReload: () => void;
    onReconnect?: () => void;
    onCopyPath: () => void;
    onOpenSshTab?: () => void;
    onOpenSftpTab?: () => void;
  }
) {
  items.push(
    {
      id: "editor-save",
      label: opts.t("editor.save"),
      icon: <Save className="h-3.5 w-3.5" />,
      shortcut: "Ctrl+S",
      disabled:
        !opts.editorReady ||
        opts.readonly ||
        !opts.isDirty ||
        opts.saving ||
        (opts.isRemote && opts.isDisconnected),
      onSelect: opts.onSave,
    },
    {
      id: "editor-reload",
      label: opts.t("editor.reload"),
      icon: <RefreshCw className="h-3.5 w-3.5" />,
      disabled: opts.loading || opts.retrying || opts.saving || opts.connecting,
      onSelect: opts.onReload,
    }
  );

  if (opts.isRemote && opts.onReconnect) {
    items.push({
      id: "editor-reconnect",
      label: opts.t("common.reconnect"),
      icon: <RotateCw className="h-3.5 w-3.5 text-ct-accent-fg" />,
      disabled: opts.connecting || opts.isRemoteConnecting,
      onSelect: opts.onReconnect,
    });
  }

  items.push({
    id: "editor-copy-path",
    label: opts.t("ctx.sftp_copy_path"),
    icon: <Copy className="h-3.5 w-3.5" />,
    onSelect: opts.onCopyPath,
  });

  if (opts.isRemote && opts.onOpenSshTab) {
    items.push(buildOpenSshMenuEntry(opts.t, "editor-open-ssh", opts.onOpenSshTab));
  }

  if (opts.isRemote && opts.onOpenSftpTab) {
    items.push(buildOpenSftpMenuEntry(opts.t, "editor-open-sftp", opts.onOpenSftpTab));
  }
}

export function buildEditorContextItems({
  t,
  editorReady = true,
  hasSelection,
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
  onCut,
  onCopy,
  onPaste,
  onSelectAll,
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
}: BuildEditorContextItemsOpts): ContextMenuEntry[] {
  const items: ContextMenuEntry[] = [
    {
      id: "editor-cut",
      label: t("ctx.cut"),
      icon: <Scissors className="h-3.5 w-3.5" />,
      shortcut: "Ctrl+X",
      disabled: !editorReady || !hasSelection || readonly,
      onSelect: onCut,
    },
    {
      id: "editor-copy",
      label: t("ctx.copy"),
      icon: <ClipboardCopy className="h-3.5 w-3.5" />,
      shortcut: "Ctrl+C",
      disabled: !editorReady || !hasSelection,
      onSelect: onCopy,
    },
    {
      id: "editor-paste",
      label: t("ctx.paste"),
      icon: <Clipboard className="h-3.5 w-3.5" />,
      shortcut: "Ctrl+V",
      disabled: !editorReady || readonly,
      onSelect: onPaste,
    },
    {
      id: "editor-select-all",
      label: t("ctx.select_all"),
      icon: <TextSelect className="h-3.5 w-3.5" />,
      shortcut: "Ctrl+A",
      disabled: !editorReady,
      onSelect: onSelectAll,
    },
    { type: "separator", id: "sep-editor-search" },
  ];

  appendSearchItems(items, {
    t,
    editorReady,
    readonly,
    onFind,
    onReplace,
    onGotoLine,
  });

  if (onToggleWordWrap || onToggleReadonly || (onToggleEol && eol)) {
    items.push({ type: "separator", id: "sep-editor-view" });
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

  items.push({ type: "separator", id: "sep-editor-file" });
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

  appendFileSurfaceFooterItems(items, {
    t,
    idPrefix: "editor",
    sepId: "sep-editor-close",
    onOpenSettings,
    onClose,
  });

  return items;
}
