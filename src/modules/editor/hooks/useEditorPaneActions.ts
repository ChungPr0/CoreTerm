import React, { useCallback, useEffect } from "react";
import { selectAll } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { EDITOR_FONT_SIZE_MAX, EDITOR_FONT_SIZE_MIN } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import type { ContextMenuEntry } from "@/shared/ui";
import { copyText, readText } from "@/shared/utils/clipboard";
import { getEditableInput } from "@/shared/utils/editableTarget";
import {
  buildEditorBannerMenu,
  buildEditorContextItems,
  buildEditorStatusBarMenu,
  buildEditorToolbarMenu,
} from "../menus/editorMenus";
import type { useEditorFileSession } from "./useEditorFileSession";
import type { useEditorSearch } from "./useEditorSearch";

interface UseEditorPaneActionsOpts {
  isActive: boolean;
  hasBlockingModal: boolean;
  hasLoadErrorModal: boolean;
  gotoOpen: boolean;
  editorReady: boolean;
  effectiveReadonly: boolean;
  fileReadonly: boolean;
  isDirty: boolean;
  wordWrap: boolean;
  fontSize: number;
  editorFontSize: number;
  viewRef: React.MutableRefObject<EditorView | null>;
  editorHostRef: React.RefObject<HTMLDivElement>;
  saveFnRef: React.MutableRefObject<() => Promise<boolean>>;
  openFindRef: React.MutableRefObject<(withReplace: boolean) => void>;
  openGotoRef: React.MutableRefObject<() => void>;
  closeFindRef: React.MutableRefObject<() => void>;
  session: ReturnType<typeof useEditorFileSession>;
  search: ReturnType<typeof useEditorSearch>;
  onSetWordWrap: React.Dispatch<React.SetStateAction<boolean>>;
  onSetFontSize: React.Dispatch<React.SetStateAction<number>>;
  onAdjustFontSize: (delta: number) => void;
  onOpenGotoBar: () => void;
  onToggleReadonly: () => void;
  onRequestReload: () => void;
  onCopyPath: () => void;
  onRequestCloseTab: () => void;
  onShowMenu: (x: number, y: number, items: ContextMenuEntry[]) => void;
  onOpenSettings?: () => void;
  onOpenSshTab?: () => void;
  onOpenSftpTab?: () => void;
}

function shouldBypassEditorMenu(target: EventTarget | null): boolean {
  return Boolean(
    getEditableInput(target) ||
      (target as HTMLElement | null)?.closest?.("[data-modal-root='true']")
  );
}

export function useEditorPaneActions({
  isActive,
  hasBlockingModal,
  hasLoadErrorModal,
  gotoOpen,
  editorReady,
  effectiveReadonly,
  fileReadonly,
  isDirty,
  wordWrap,
  fontSize,
  editorFontSize,
  viewRef,
  editorHostRef,
  saveFnRef,
  openFindRef,
  openGotoRef,
  closeFindRef,
  session,
  search,
  onSetWordWrap,
  onSetFontSize,
  onAdjustFontSize,
  onOpenGotoBar,
  onToggleReadonly,
  onRequestReload,
  onCopyPath,
  onRequestCloseTab,
  onShowMenu,
  onOpenSettings,
  onOpenSshTab,
  onOpenSftpTab,
}: UseEditorPaneActionsOpts) {
  const { t } = useI18n();
  const zoomPercent = Math.round((fontSize / editorFontSize) * 100);

  const buildSharedMenuOpts = useCallback(
    () => ({
      t,
      editorReady: Boolean(viewRef.current) && editorReady,
      readonly: effectiveReadonly,
      fileReadonly,
      isDirty,
      saving: session.saving,
      loading: session.loading,
      retrying: session.retrying,
      connecting: session.connecting,
      isRemoteConnecting: session.isRemoteConnecting,
      wordWrap,
      eol: session.eol,
      isRemote: session.isRemote,
      isDisconnected: session.isRemoteOffline,
      onFind: () => search.openFindBar(false),
      onReplace: () => search.openFindBar(true),
      onGotoLine: onOpenGotoBar,
      onToggleWordWrap: () => onSetWordWrap((v) => !v),
      onToggleReadonly,
      onToggleEol: session.toggleEol,
      onSave: () => void session.handleSave(),
      onReload: onRequestReload,
      onReconnect: session.isRemote ? () => session.manualReconnect("tab") : undefined,
      onCopyPath,
      onOpenSshTab,
      onOpenSftpTab,
      onOpenSettings,
      onClose: onRequestCloseTab,
    }),
    [
      editorReady,
      effectiveReadonly,
      fileReadonly,
      isDirty,
      onCopyPath,
      onOpenGotoBar,
      onOpenSettings,
      onOpenSftpTab,
      onOpenSshTab,
      onRequestCloseTab,
      onRequestReload,
      onSetWordWrap,
      onToggleReadonly,
      search,
      session,
      t,
      viewRef,
      wordWrap,
    ]
  );

  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (shouldBypassEditorMenu(e.target)) return;
      e.preventDefault();
      e.stopPropagation();

      const view = viewRef.current;
      const sel = view?.state.selection.main;
      const isInsideEditorHost =
        Boolean(editorHostRef.current) &&
        e.target instanceof Node &&
        editorHostRef.current!.contains(e.target);

      if (view && isInsideEditorHost && sel && sel.empty && (e.clientX !== 0 || e.clientY !== 0)) {
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos !== null) {
          view.dispatch({ selection: { anchor: pos } });
        }
      }

      const activeSel = view?.state.selection.main;
      const selectedText =
        view && activeSel && !activeSel.empty
          ? view.state.sliceDoc(activeSel.from, activeSel.to)
          : "";

      onShowMenu(
        e.clientX,
        e.clientY,
        buildEditorContextItems({
          ...buildSharedMenuOpts(),
          hasSelection: selectedText.length > 0,
          onCut: () => {
            if (!view || !selectedText || effectiveReadonly) return;
            void copyText(selectedText);
            view.dispatch(view.state.replaceSelection(""));
            view.focus();
          },
          onCopy: () => {
            if (selectedText) void copyText(selectedText);
            view?.focus();
          },
          onPaste: () => {
            if (!view || effectiveReadonly) return;
            void readText().then((txt) => {
              if (!txt || !viewRef.current) return;
              viewRef.current.dispatch(viewRef.current.state.replaceSelection(txt));
              viewRef.current.focus();
            });
          },
          onSelectAll: () => {
            if (!view) return;
            selectAll(view);
            view.focus();
          },
        })
      );
    },
    [buildSharedMenuOpts, editorHostRef, effectiveReadonly, onShowMenu, viewRef]
  );

  const handleToolbarContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (shouldBypassEditorMenu(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      onShowMenu(e.clientX, e.clientY, buildEditorToolbarMenu(buildSharedMenuOpts()));
    },
    [buildSharedMenuOpts, onShowMenu]
  );

  const handleBannerContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const selectedText = window.getSelection()?.toString() ?? "";
      onShowMenu(
        e.clientX,
        e.clientY,
        buildEditorBannerMenu({
          t,
          selectedText,
          isConnecting: session.connecting || session.isRemoteConnecting,
          reloadDisabled:
            session.loading || session.retrying || session.saving || session.connecting,
          onCopy: (text) => void copyText(text),
          onReconnect: () => session.manualReconnect("banner"),
          onReload: onRequestReload,
          onOpenSettings,
          onClose: onRequestCloseTab,
        })
      );
    },
    [onOpenSettings, onRequestCloseTab, onRequestReload, onShowMenu, session, t]
  );

  const handleStatusBarContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (shouldBypassEditorMenu(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      onShowMenu(
        e.clientX,
        e.clientY,
        buildEditorStatusBarMenu({
          t,
          editorReady: Boolean(viewRef.current) && editorReady,
          readonly: effectiveReadonly,
          fileReadonly,
          isRemote: session.isRemote,
          wordWrap,
          eol: session.eol,
          zoomPercent,
          canZoomIn: fontSize < EDITOR_FONT_SIZE_MAX,
          canZoomOut: fontSize > EDITOR_FONT_SIZE_MIN,
          onGotoLine: onOpenGotoBar,
          onToggleEol: session.toggleEol,
          onZoomIn: () => onAdjustFontSize(1),
          onZoomOut: () => onAdjustFontSize(-1),
          onZoomReset: () => onSetFontSize(editorFontSize),
          onToggleWordWrap: () => onSetWordWrap((v) => !v),
          onToggleReadonly,
          onCopyPath,
          onOpenSettings,
          onClose: onRequestCloseTab,
        })
      );
    },
    [
      editorFontSize,
      editorReady,
      effectiveReadonly,
      fileReadonly,
      fontSize,
      onAdjustFontSize,
      onCopyPath,
      onOpenGotoBar,
      onOpenSettings,
      onRequestCloseTab,
      onSetFontSize,
      onSetWordWrap,
      onShowMenu,
      onToggleReadonly,
      session.eol,
      session.isRemote,
      session.toggleEol,
      t,
      viewRef,
      wordWrap,
      zoomPercent,
    ]
  );

  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        hasBlockingModal ||
        gotoOpen ||
        session.confirmDiscard ||
        session.pendingSudoAction ||
        hasLoadErrorModal
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        const key = e.key.toLowerCase();
        if (key === "s") {
          e.preventDefault();
          e.stopPropagation();
          void saveFnRef.current();
          return;
        }
        if (key === "f") {
          e.preventDefault();
          e.stopPropagation();
          openFindRef.current(false);
          return;
        }
        if (key === "h") {
          e.preventDefault();
          e.stopPropagation();
          openFindRef.current(true);
          return;
        }
        if (key === "g") {
          e.preventDefault();
          e.stopPropagation();
          openGotoRef.current();
          return;
        }
        if (key === "=" || key === "+") {
          e.preventDefault();
          e.stopPropagation();
          onAdjustFontSize(1);
          return;
        }
        if (key === "-") {
          e.preventDefault();
          e.stopPropagation();
          onAdjustFontSize(-1);
          return;
        }
        if (key === "0") {
          e.preventDefault();
          e.stopPropagation();
          onSetFontSize(editorFontSize);
          return;
        }
      }
      if (e.key === "Escape" && search.findOpen) {
        e.preventDefault();
        e.stopPropagation();
        closeFindRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    closeFindRef,
    editorFontSize,
    gotoOpen,
    hasBlockingModal,
    hasLoadErrorModal,
    isActive,
    onAdjustFontSize,
    onSetFontSize,
    openFindRef,
    openGotoRef,
    saveFnRef,
    search.findOpen,
    session.confirmDiscard,
    session.pendingSudoAction,
  ]);

  return {
    zoomPercent,
    handleContextMenu,
    handleToolbarContextMenu,
    handleBannerContextMenu,
    handleStatusBarContextMenu,
  };
}
