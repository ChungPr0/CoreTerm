import React, { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  EDITOR_FONT_SIZE_MAX,
  EDITOR_FONT_SIZE_MIN,
  TOAST_COPY_MS,
} from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import { ConnectingBar, FindBar, ReconnectBanner, useAlert } from "@/shared/ui";
import { copyText } from "@/shared/utils/clipboard";
import { getEditableInput } from "@/shared/utils/editableTarget";
import { SudoConfirmModal } from "@/modules/files";
import { useSettingsStore } from "@/modules/settings";
import {
  shouldPreventRightClickSelectionCollapse,
  useCodeMirrorView,
} from "../hooks/useCodeMirrorView";
import { useEditorFileSession } from "../hooks/useEditorFileSession";
import { useEditorPaneActions } from "../hooks/useEditorPaneActions";
import { useEditorSearch } from "../hooks/useEditorSearch";
import type { EditorLineEnding, FileEditorPaneProps } from "../types";
import { EditorDiscardModal } from "./EditorDiscardModal";
import { EditorGotoLineModal } from "./EditorGotoLineModal";
import { EditorLoadErrorView } from "./EditorLoadErrorView";
import { EditorStatusBar } from "./EditorStatusBar";
import { EditorToolbar } from "./EditorToolbar";

export const FileEditorPane: React.FC<FileEditorPaneProps> = ({
  tab,
  file,
  isActive,
  hasBlockingModal = false,
  hasTopLevelModal = false,
  pauseAutoReconnect = false,
  findToken = 0,
  closeRequestToken = 0,
  onDirtyChange,
  onForceClose,
  onCancelCloseRequest,
  onShowMenu,
  onModalChange,
  onSaved,
  onOpenSettings,
  onOpenSshTab,
  onOpenSftpTab,
}) => {
  const { t } = useI18n();
  const alert = useAlert();

  const editorFontSize = useSettingsStore((s) => s.settings.editorFontSize);
  const editorWordWrap = useSettingsStore((s) => s.settings.editorWordWrap);
  const editorLineNumbers = useSettingsStore((s) => s.settings.editorLineNumbers);
  const editorHighlightActiveLine = useSettingsStore(
    (s) => s.settings.editorHighlightActiveLine
  );
  const editorTabSize = useSettingsStore((s) => s.settings.editorTabSize);

  const [fileReadonly, setFileReadonly] = useState(false);
  const [userReadonly, setUserReadonly] = useState(false);
  const [wordWrap, setWordWrap] = useState(editorWordWrap);
  const [fontSize, setFontSize] = useState(editorFontSize);
  const [isDirty, setIsDirty] = useState(false);
  const [gotoOpen, setGotoOpen] = useState(false);

  const prevDefaultFontRef = useRef(editorFontSize);
  const prevDefaultWrapRef = useRef(editorWordWrap);
  useEffect(() => {
    if (prevDefaultFontRef.current !== editorFontSize) {
      prevDefaultFontRef.current = editorFontSize;
      setFontSize(editorFontSize);
    }
  }, [editorFontSize]);
  useEffect(() => {
    if (prevDefaultWrapRef.current !== editorWordWrap) {
      prevDefaultWrapRef.current = editorWordWrap;
      setWordWrap(editorWordWrap);
    }
  }, [editorWordWrap]);

  const effectiveReadonly = fileReadonly || userReadonly;
  const isDirtyRef = useRef(false);
  const readonlyRef = useRef(effectiveReadonly);
  const saveFnRef = useRef<() => Promise<boolean>>(async () => false);
  const openFindRef = useRef<(withReplace: boolean) => void>(() => {});
  const openGotoRef = useRef<() => void>(() => {});
  const closeFindRef = useRef<() => void>(() => {});
  const findNextRef = useRef<() => void>(() => {});
  const findPrevRef = useRef<() => void>(() => {});
  const findOpenRef = useRef<boolean>(false);
  const savedDocInitRef = useRef("");
  const savedEolInitRef = useRef<EditorLineEnding>("LF");
  const eolInitRef = useRef<EditorLineEnding>("LF");
  const prevFindTokenRef = useRef(findToken);
  const prevCloseTokenRef = useRef(closeRequestToken);

  isDirtyRef.current = isDirty;
  readonlyRef.current = effectiveReadonly;

  const updateDirty = useCallback(
    (next: boolean) => {
      setIsDirty(next);
      onDirtyChange(next);
    },
    [onDirtyChange]
  );

  const cm = useCodeMirrorView({
    wordWrap,
    effectiveReadonly,
    fontSize,
    showLineNumbers: editorLineNumbers,
    showActiveLine: editorHighlightActiveLine,
    tabSize: editorTabSize,
    savedDocRef: savedDocInitRef,
    savedEolRef: savedEolInitRef,
    eolRef: eolInitRef,
    saveFnRef,
    openFindRef,
    openGotoRef,
    findNextRef,
    findPrevRef,
    findOpenRef,
    onUpdateDirty: updateDirty,
  });

  const handleBeforeOpenFind = useCallback(() => setGotoOpen(false), []);

  const search = useEditorSearch({
    viewRef: cm.viewRef,
    readonlyRef,
    docVersion: cm.docVersion,
    cursorPos: cm.cursorPos,
    onBeforeOpenFind: handleBeforeOpenFind,
  });

  const handleResetOverlays = useCallback(() => {
    search.resetSearchState();
    setGotoOpen(false);
  }, [search]);

  const session = useEditorFileSession({
    tab,
    file,
    viewRef: cm.viewRef,
    fileReadonly,
    userReadonly,
    pauseAutoReconnect,
    onSetFileReadonly: setFileReadonly,
    onUpdateDirty: updateDirty,
    onResetOverlays: handleResetOverlays,
    onSetLangId: cm.setLangId,
    onApplyLanguage: cm.applyLanguage,
    onMountEditor: cm.mountEditor,
    onDestroyEditor: cm.destroyEditor,
    onSetCursorPos: cm.setCursorPos,
    onSetTotalChars: cm.setTotalChars,
    onSaved,
  });

  savedDocInitRef.current = session.savedDocRef.current;
  savedEolInitRef.current = session.savedEolRef.current;
  eolInitRef.current = session.eolRef.current;
  saveFnRef.current = session.handleSave;

  const editorReady = !session.loading && !session.loadError;
  const hasLoadErrorModal = !session.loading && Boolean(session.loadError);

  const openGotoBar = useCallback(() => {
    if (search.findOpen) search.closeFindBar();
    setGotoOpen(true);
  }, [search]);

  openFindRef.current = search.openFindBar;
  openGotoRef.current = openGotoBar;
  closeFindRef.current = search.closeFindBar;
  findNextRef.current = search.handleFindNext;
  findPrevRef.current = search.handleFindPrev;
  findOpenRef.current = search.findOpen;

  const hasEditorModal =
    isActive &&
    (gotoOpen ||
      session.confirmDiscard !== null ||
      session.pendingSudoAction !== null ||
      hasLoadErrorModal);
  useEffect(() => {
    onModalChange?.(tab.tabId, hasEditorModal);
    return () => {
      onModalChange?.(tab.tabId, false);
    };
  }, [hasEditorModal, onModalChange, tab.tabId]);

  useEffect(() => {
    if (isActive && cm.viewRef.current && !search.findOpen && !gotoOpen && !session.confirmDiscard) {
      window.requestAnimationFrame(() => cm.viewRef.current?.focus());
    }
  }, [cm.viewRef, gotoOpen, isActive, search.findOpen, session.confirmDiscard]);

  useEffect(() => {
    if (findToken > prevFindTokenRef.current) {
      prevFindTokenRef.current = findToken;
      search.openFindBar(false);
    }
  }, [findToken, search]);

  useEffect(() => {
    if (closeRequestToken > prevCloseTokenRef.current) {
      prevCloseTokenRef.current = closeRequestToken;
      if (isDirtyRef.current) {
        session.setConfirmDiscard("close");
      } else {
        onForceClose();
      }
    }
  }, [closeRequestToken, onForceClose, session]);

  const requestReload = useCallback(() => {
    if (session.savingRef.current || session.loading || session.retrying || session.connecting) return;
    if (isDirtyRef.current) {
      session.setConfirmDiscard("reload");
      return;
    }
    if (session.isRemote && session.isRemoteOffline) {
      session.reconnectAndReload(false);
      return;
    }
    void session.loadFile();
  }, [session]);

  const adjustFontSize = useCallback((delta: number) => {
    setFontSize((prev) =>
      Math.max(EDITOR_FONT_SIZE_MIN, Math.min(EDITOR_FONT_SIZE_MAX, prev + delta))
    );
  }, []);

  const handleCopyPath = useCallback(() => {
    void copyText(file.path).then(() => alert.info(t("files.copied"), TOAST_COPY_MS));
  }, [alert, file.path, t]);

  const requestCloseTab = useCallback(() => {
    if (isDirtyRef.current) {
      session.setConfirmDiscard("close");
    } else {
      onForceClose();
    }
  }, [onForceClose, session]);

  const handleToggleReadonly = useCallback(() => {
    if (fileReadonly) {
      if (session.isRemote) {
        session.requestUnlockWithSudo();
      }
      return;
    }
    setUserReadonly((v) => !v);
  }, [fileReadonly, session]);

  const actions = useEditorPaneActions({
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
    viewRef: cm.viewRef,
    editorHostRef: cm.editorHostRef,
    saveFnRef,
    openFindRef,
    openGotoRef,
    closeFindRef,
    session,
    search,
    onSetWordWrap: setWordWrap,
    onSetFontSize: setFontSize,
    onAdjustFontSize: adjustFontSize,
    onOpenGotoBar: openGotoBar,
    onToggleReadonly: handleToggleReadonly,
    onRequestReload: requestReload,
    onCopyPath: handleCopyPath,
    onRequestCloseTab: requestCloseTab,
    onShowMenu,
    onOpenSettings,
    onOpenSshTab,
    onOpenSftpTab,
  });

  const showConnectingBanner =
    session.isRemoteConnecting &&
    (tab.reconnectSource === "auto" || tab.reconnectSource === "banner");
  const showReconnectBanner =
    session.hasLoadedDoc &&
    !session.loadError &&
    (session.isRemoteOffline || showConnectingBanner);

  return (
    <div
      onContextMenu={actions.handleContextMenu}
      className="relative flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-ct-editor text-ct-fg"
    >
      {session.isRemoteConnecting && <ConnectingBar />}

      <EditorToolbar
        hostLabel={file.hostLabel}
        path={file.path}
        editorReady={editorReady}
        findOpen={search.findOpen}
        gotoOpen={gotoOpen}
        wordWrap={wordWrap}
        effectiveReadonly={session.effectiveReadonly}
        fileReadonly={session.fileReadonly}
        sudoMode={session.sudoMode}
        loading={session.loading}
        retrying={session.retrying}
        saving={session.saving}
        connecting={session.connecting}
        isDirty={isDirty}
        isRemoteOffline={session.isRemoteOffline}
        isRemote={session.isRemote}
        isRemoteConnecting={session.isRemoteConnecting}
        onCopyPath={handleCopyPath}
        onOpenFind={() => search.openFindBar(false)}
        onOpenGoto={openGotoBar}
        onToggleWordWrap={() => setWordWrap((v) => !v)}
        onToggleReadonly={handleToggleReadonly}
        onReload={requestReload}
        onSave={() => void session.handleSave()}
        onContextMenu={actions.handleToolbarContextMenu}
      />

      <div
        onContextMenu={actions.handleContextMenu}
        onMouseDownCapture={(e) => {
          if (getEditableInput(e.target)) return;
          const view = cm.viewRef.current;
          if (
            view &&
            shouldPreventRightClickSelectionCollapse(e.button, view.state.selection.main.empty)
          ) {
            e.preventDefault();
          }
        }}
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-ct-editor"
      >
        <FindBar
          isOpen={search.findOpen && editorReady}
          inputRef={search.findInputRef}
          query={search.findQuery}
          onChangeQuery={search.setFindQuery}
          caseSensitive={search.caseSensitive}
          onToggleCaseSensitive={() => search.setCaseSensitive((v) => !v)}
          wholeWord={search.wholeWord}
          onToggleWholeWord={() => search.setWholeWord((v) => !v)}
          regex={search.regex}
          onToggleRegex={() => search.setRegex((v) => !v)}
          invalidRegex={search.invalidRegex}
          matches={search.findMatches}
          onFindPrev={search.handleFindPrev}
          onFindNext={search.handleFindNext}
          onClose={search.closeFindBar}
          allowReplace
          showReplace={search.showReplace}
          onToggleReplace={() => search.setShowReplace((v) => !v)}
          replaceQuery={search.replaceQuery}
          onChangeReplaceQuery={search.setReplaceQuery}
          replaceReadonly={session.effectiveReadonly}
          onReplaceNext={search.handleReplaceNext}
          onReplaceAll={search.handleReplaceAll}
        />

        {session.loading && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-ct-editor text-xs text-ct-fg-muted select-none">
            <RefreshCw className="h-4 w-4 animate-spin text-ct-fg-muted" />
            <span>{t("editor.loading")}</span>
          </div>
        )}

        {!session.loading && session.loadError && (
          <EditorLoadErrorView
            isOpen={isActive}
            closeOnEscape={isActive && !hasTopLevelModal}
            loadError={session.loadError}
            loadErrDisconnected={session.loadErrDisconnected}
            loadErrPermissionDenied={session.loadErrPermissionDenied}
            connecting={session.connecting}
            retrying={session.retrying}
            isAutoReconnect={session.isAutoReconnect}
            onForceClose={onForceClose}
            onReconnectAndReload={() => session.reconnectAndReload(true)}
            onRetryLoad={() => void session.loadFile(true)}
            onRetryLoadWithSudo={
              session.isRemote ? () => void session.loadFile(true, true) : undefined
            }
          />
        )}

        <div
          ref={cm.editorHostRef}
          className={`min-h-0 flex-1 overflow-hidden ${
            session.loading || session.loadError ? "hidden" : "block"
          }`}
        />

        {showReconnectBanner && (
          <ReconnectBanner
            isDisconnected={session.isRemoteOffline}
            isConnecting={session.isRemoteConnecting}
            isAutoReconnect={session.isAutoReconnect}
            onReconnect={() => session.manualReconnect("banner")}
            onContextMenu={actions.handleBannerContextMenu}
          />
        )}
      </div>

      <EditorStatusBar
        cursorPos={cm.cursorPos}
        totalChars={cm.totalChars}
        langId={cm.langId}
        editorReady={editorReady}
        effectiveReadonly={session.effectiveReadonly}
        zoomPercent={actions.zoomPercent}
        eol={session.eol}
        onSelectEol={session.setLineEnding}
        onContextMenu={actions.handleStatusBarContextMenu}
      />

      <EditorGotoLineModal
        view={cm.viewRef.current}
        isOpen={isActive && gotoOpen && editorReady}
        closeOnEscape={!hasTopLevelModal}
        totalLines={cm.totalLines}
        onClose={() => setGotoOpen(false)}
      />

      <EditorDiscardModal
        confirmDiscard={isActive ? session.confirmDiscard : null}
        closeOnEscape={!hasTopLevelModal}
        fileName={file.name}
        saving={session.saving}
        canSaveAndClose={!session.effectiveReadonly && !session.isRemoteOffline}
        onCancel={() => {
          const wasClosing = session.confirmDiscard === "close";
          session.setConfirmDiscard(null);
          if (wasClosing) onCancelCloseRequest?.();
        }}
        onDiscard={() => {
          const action = session.confirmDiscard;
          session.setConfirmDiscard(null);
          if (action === "close") onForceClose();
          else if (session.isRemote && session.isRemoteOffline) session.reconnectAndReload(false);
          else void session.loadFile();
        }}
        onSaveAndClose={async () => {
          const ok = await session.handleSave(true);
          session.setConfirmDiscard(null);
          if (ok) onForceClose();
        }}
      />

      <SudoConfirmModal
        isOpen={isActive && session.pendingSudoAction !== null}
        onClose={() => {
          if (!session.elevatingSudo) session.setPendingSudoAction(null);
        }}
        closeOnEscape={!hasTopLevelModal}
        busy={session.elevatingSudo}
        title={
          session.pendingSudoAction?.kind === "unlock"
            ? t("editor.sudo_unlock_title")
            : t("editor.sudo_save_title")
        }
        description={
          session.pendingSudoAction?.kind === "unlock"
            ? t("editor.sudo_unlock_desc")
            : t("editor.sudo_save_desc")
        }
        targetPath={file.path}
        confirmLabel={
          session.pendingSudoAction?.kind === "unlock"
            ? t("editor.sudo_unlock_confirm")
            : t("sftp.retry_as_sudo")
        }
        onConfirm={async () => {
          const res = await session.confirmPendingSudoAction();
          if (res.ok && res.closeAfter) {
            onForceClose();
          }
        }}
      />
    </div>
  );
};
