import { useCallback, useEffect, useRef, useState } from "react";
import type { EditorView } from "@codemirror/view";
import { SFTP_DISCONNECT_RE } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import type { EditorTabMeta, FileWriteResultDto, TerminalTabItem } from "@/shared/types/ipc";
import { useAlert } from "@/shared/ui";
import {
  extractRawErrorMessage,
  formatLocalizedError,
  isSftpPermissionDeniedError,
  isSudoCancelledError,
} from "@/shared/utils/formatError";
import { localFsApi } from "@/modules/files";
import { sftpApi } from "@/modules/sftp";
import { useTabsStore } from "@/modules/workspace";
import type { EditorCursorPos, EditorDiscardAction, EditorLineEnding } from "../types";
import {
  convertLineEnding,
  detectEditorLanguage,
  detectLineEnding,
  normalizeToLf,
} from "../utils/editorLanguage";
import { applyEditorJump } from "./useCodeMirrorView";
import { useEditorRemoteConnection } from "./useEditorRemoteConnection";

interface UseEditorFileSessionOpts {
  tab: TerminalTabItem;
  file: EditorTabMeta;
  viewRef: React.MutableRefObject<EditorView | null>;
  fileReadonly: boolean;
  userReadonly: boolean;
  pauseAutoReconnect?: boolean;
  onSetFileReadonly: (readonly: boolean) => void;
  onUpdateDirty: (dirty: boolean) => void;
  onResetOverlays: () => void;
  onSetLangId: (langId: string) => void;
  onApplyLanguage: (langId: string) => void;
  onMountEditor: (lfDoc: string, isReadonly: boolean) => void;
  onDestroyEditor: () => void;
  onSetCursorPos: (pos: EditorCursorPos) => void;
  onSetTotalChars: (chars: number) => void;
  onSaved?: (res: FileWriteResultDto) => void;
}

export function useEditorFileSession({
  tab,
  file,
  viewRef,
  fileReadonly,
  userReadonly,
  pauseAutoReconnect = false,
  onSetFileReadonly,
  onUpdateDirty,
  onResetOverlays,
  onSetLangId,
  onApplyLanguage,
  onMountEditor,
  onDestroyEditor,
  onSetCursorPos,
  onSetTotalChars,
  onSaved,
}: UseEditorFileSessionOpts) {
  const { t } = useI18n();
  const alert = useAlert();

  const [loading, setLoading] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sudoMode, setSudoMode] = useState(Boolean(file.initialSudo));
  const [elevatingSudo, setElevatingSudo] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadErrDisconnected, setLoadErrDisconnected] = useState(false);
  const [loadErrPermissionDenied, setLoadErrPermissionDenied] = useState(false);
  const [pendingSudoAction, setPendingSudoAction] = useState<
    null | { kind: "unlock" } | { kind: "save"; closeAfter: boolean }
  >(null);
  const [hasLoadedDoc, setHasLoadedDoc] = useState(false);
  const [eol, setEol] = useState<EditorLineEnding>("LF");
  const [savedEol, setSavedEol] = useState<EditorLineEnding>("LF");
  const [confirmDiscard, setConfirmDiscard] = useState<EditorDiscardAction>(null);

  const isRemote = file.kind === "remote";
  const effectiveReadonly = fileReadonly || userReadonly;

  const mountedRef = useRef(true);
  const savedDocRef = useRef<string>("");
  const savedEolRef = useRef<EditorLineEnding>("LF");
  const eolRef = useRef<EditorLineEnding>("LF");
  const savingRef = useRef(false);
  const sudoModeRef = useRef(sudoMode);
  const readonlyRef = useRef(false);
  const userReadonlyRef = useRef(userReadonly);
  const hasLoadedRef = useRef(false);
  const loadErrorRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const lastHandledJumpSeqRef = useRef<number>(0);
  const targetLocationRef = useRef({
    targetLine: file.targetLine,
    targetCol: file.targetCol,
    jumpSeq: file.jumpSeq,
  });
  targetLocationRef.current = {
    targetLine: file.targetLine,
    targetCol: file.targetCol,
    jumpSeq: file.jumpSeq,
  };
  const loadFileRef = useRef<(isRetry?: boolean, forceSudo?: boolean) => Promise<void>>(
    async () => {}
  );

  savingRef.current = saving;
  sudoModeRef.current = sudoMode;
  readonlyRef.current = effectiveReadonly;
  userReadonlyRef.current = userReadonly;
  hasLoadedRef.current = hasLoadedDoc;
  loadErrorRef.current = loadError;
  eolRef.current = eol;
  savedEolRef.current = savedEol;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleStartInitialConnect = useCallback(() => {
    setLoading(true);
    setLoadError(null);
  }, []);

  const handleConnectFailed = useCallback((localizedError: string, hasLoaded: boolean) => {
    setLoading(false);
    setRetrying(false);
    if (!hasLoaded) {
      setLoadError(localizedError);
      setLoadErrDisconnected(true);
    }
  }, []);

  const remoteConn = useEditorRemoteConnection({
    tab,
    isRemote,
    filePath: file.path,
    pauseAutoReconnect,
    hasLoadedRef,
    loadErrorRef,
    loadFileRef,
    onStartInitialConnect: handleStartInitialConnect,
    onConnectFailed: handleConnectFailed,
  });

  const loadFile = useCallback(
    async (isRetry = false, forceSudo?: boolean) => {
      const seq = ++loadSeqRef.current;
      const useSudo = isRemote && (forceSudo ?? sudoModeRef.current);
      if (isRetry) {
        setRetrying(true);
      } else {
        setLoading(true);
        setLoadError(null);
        setLoadErrDisconnected(false);
        setLoadErrPermissionDenied(false);
      }
      setConfirmDiscard(null);
      setPendingSudoAction(null);
      onResetOverlays();
      onDestroyEditor();

      const detectedLang = detectEditorLanguage(file.name);
      onSetLangId(detectedLang.id);

      try {
        const dto = isRemote
          ? await sftpApi.sftpReadFile(tab.tabId, file.path, useSudo)
          : await localFsApi.localReadFile(file.path);
        if (!mountedRef.current || seq !== loadSeqRef.current) return;

        if (useSudo) {
          sudoModeRef.current = true;
          setSudoMode(true);
        }

        const detectedEol = detectLineEnding(dto.content);
        const lfDoc = normalizeToLf(dto.content);
        savedDocRef.current = lfDoc;
        savedEolRef.current = detectedEol;
        eolRef.current = detectedEol;

        setEol(detectedEol);
        setSavedEol(detectedEol);
        onSetFileReadonly(dto.readonly);
        setHasLoadedDoc(true);
        setLoadError(null);
        setLoadErrDisconnected(false);
        setLoadErrPermissionDenied(false);
        onUpdateDirty(false);
        onSetCursorPos({ line: 1, col: 1, selLen: 0 });
        onSetTotalChars(lfDoc.length);
        setLoading(false);
        setRetrying(false);

        window.requestAnimationFrame(() => {
          if (!mountedRef.current || seq !== loadSeqRef.current) return;
          onMountEditor(lfDoc, dto.readonly || userReadonlyRef.current);
          onApplyLanguage(detectedLang.id);
          const { targetLine, targetCol, jumpSeq } = targetLocationRef.current;
          if (viewRef.current && targetLine) {
            applyEditorJump(viewRef.current, targetLine, targetCol);
            lastHandledJumpSeqRef.current = jumpSeq ?? 1;
          }
        });
      } catch (err) {
        if (!mountedRef.current || seq !== loadSeqRef.current) return;
        const raw = extractRawErrorMessage(err);
        const disconnectedErr = isRemote && SFTP_DISCONNECT_RE.test(raw);
        if (disconnectedErr) {
          useTabsStore.getState().setSftpState(tab.tabId, "DISCONNECTED");
        }
        setLoading(false);
        setRetrying(false);
        setHasLoadedDoc(false);
        setLoadErrDisconnected(disconnectedErr);
        const permDenied = isRemote && !useSudo && isSftpPermissionDeniedError(err);
        setLoadErrPermissionDenied(permDenied || (isRemote && isSudoCancelledError(err)));
        if (isSudoCancelledError(err)) {
          alert.info(formatLocalizedError(err, t));
          return;
        }
        setLoadError(formatLocalizedError(err, t));
      }
    },
    [
      alert,
      file.name,
      file.path,
      isRemote,
      onApplyLanguage,
      onDestroyEditor,
      onMountEditor,
      onResetOverlays,
      onSetCursorPos,
      onSetFileReadonly,
      onSetLangId,
      onSetTotalChars,
      onUpdateDirty,
      t,
      tab.tabId,
    ]
  );

  loadFileRef.current = loadFile;

  useEffect(() => {
    sudoModeRef.current = Boolean(file.initialSudo);
    setSudoMode(Boolean(file.initialSudo));
    setPendingSudoAction(null);
    setLoadErrPermissionDenied(false);
    onSetFileReadonly(false);
    const timer = window.setTimeout(() => {
      if (!mountedRef.current) return;
      if (isRemote) void remoteConn.connectRef.current(true);
      else void loadFile();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      remoteConn.bumpConnectSeq();
      loadSeqRef.current += 1;
      lastHandledJumpSeqRef.current = 0;
      onDestroyEditor();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.kind, file.path]);

  useEffect(() => {
    if (!hasLoadedDoc || !file.targetLine) return;
    const seq = file.jumpSeq ?? 1;
    if (lastHandledJumpSeqRef.current === seq) return;
    const raf = window.requestAnimationFrame(() => {
      const view = viewRef.current;
      if (!view) return;
      if (applyEditorJump(view, file.targetLine, file.targetCol)) {
        lastHandledJumpSeqRef.current = seq;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [file.jumpSeq, file.targetCol, file.targetLine, hasLoadedDoc, viewRef]);

  const saveWithOptions = useCallback(
    async (opts?: { forceSudo?: boolean; closeAfter?: boolean }): Promise<boolean> => {
      if (!viewRef.current || savingRef.current || readonlyRef.current) return false;
      const lfDoc = viewRef.current.state.doc.toString();
      const payload = convertLineEnding(lfDoc, eolRef.current);
      const useSudo = isRemote && (opts?.forceSudo ?? sudoModeRef.current);

      setSaving(true);
      try {
        const res = isRemote
          ? await sftpApi.sftpWriteFile(tab.tabId, file.path, payload, useSudo)
          : await localFsApi.localWriteFile(file.path, payload);

        if (useSudo) {
          sudoModeRef.current = true;
          setSudoMode(true);
        }
        savedDocRef.current = lfDoc;
        savedEolRef.current = eolRef.current;
        setSavedEol(eolRef.current);
        onUpdateDirty(false);
        onSaved?.(res);
        return true;
      } catch (err) {
        if (isRemote && SFTP_DISCONNECT_RE.test(extractRawErrorMessage(err))) {
          useTabsStore.getState().setSftpState(tab.tabId, "DISCONNECTED");
        }
        if (isRemote && !useSudo && isSftpPermissionDeniedError(err)) {
          setPendingSudoAction({ kind: "save", closeAfter: Boolean(opts?.closeAfter) });
          return false;
        }
        if (!isSudoCancelledError(err)) {
          alert.error(formatLocalizedError(err, t));
        }
        return false;
      } finally {
        setSaving(false);
      }
    },
    [alert, file.path, isRemote, onSaved, onUpdateDirty, t, tab.tabId, viewRef]
  );

  const handleSave = useCallback(
    (closeAfter = false): Promise<boolean> => saveWithOptions({ closeAfter }),
    [saveWithOptions]
  );

  const requestUnlockWithSudo = useCallback(() => {
    if (!isRemote || !fileReadonly || elevatingSudo) return;
    setPendingSudoAction({ kind: "unlock" });
  }, [elevatingSudo, fileReadonly, isRemote]);

  const confirmPendingSudoAction = useCallback(async (): Promise<{
    ok: boolean;
    closeAfter: boolean;
  }> => {
    const action = pendingSudoAction;
    if (!action || !isRemote) return { ok: false, closeAfter: false };
    setElevatingSudo(true);
    try {
      if (action.kind === "unlock") {
        await sftpApi.sftpElevate(tab.tabId);
        if (!mountedRef.current) return { ok: false, closeAfter: false };
        sudoModeRef.current = true;
        setSudoMode(true);
        onSetFileReadonly(false);
        setPendingSudoAction(null);
        window.requestAnimationFrame(() => viewRef.current?.focus());
        return { ok: true, closeAfter: false };
      }
      setPendingSudoAction(null);
      const ok = await saveWithOptions({ forceSudo: true, closeAfter: action.closeAfter });
      return { ok, closeAfter: ok && action.closeAfter };
    } catch (err) {
      if (!isSudoCancelledError(err)) {
        alert.error(formatLocalizedError(err, t));
      }
      return { ok: false, closeAfter: false };
    } finally {
      if (mountedRef.current) setElevatingSudo(false);
    }
  }, [alert, isRemote, onSetFileReadonly, pendingSudoAction, saveWithOptions, t, tab.tabId, viewRef]);

  const setLineEnding = useCallback(
    (next: EditorLineEnding) => {
      if (effectiveReadonly || loading || next === eol) return;
      eolRef.current = next;
      setEol(next);
      const currentDoc = viewRef.current?.state.doc.toString() ?? savedDocRef.current;
      const dirty = currentDoc !== savedDocRef.current || next !== savedEolRef.current;
      onUpdateDirty(dirty);
    },
    [effectiveReadonly, eol, loading, onUpdateDirty, viewRef]
  );

  const toggleEol = useCallback(() => {
    setLineEnding(eol === "LF" ? "CRLF" : "LF");
  }, [eol, setLineEnding]);

  return {
    loading,
    retrying,
    connecting: remoteConn.connecting,
    authBlocked: remoteConn.authBlocked,
    saving,
    sudoMode,
    elevatingSudo,
    loadError,
    loadErrDisconnected,
    loadErrPermissionDenied,
    pendingSudoAction,
    setPendingSudoAction,
    hasLoadedDoc,
    fileReadonly,
    effectiveReadonly,
    isRemote,
    isRemoteConnecting: remoteConn.isRemoteConnecting,
    isRemoteOffline: remoteConn.isRemoteOffline,
    isAutoReconnect: remoteConn.isAutoReconnect,
    eol,
    confirmDiscard,
    setConfirmDiscard,
    savedDocRef,
    savedEolRef,
    eolRef,
    savingRef,
    readonlyRef,
    hasLoadedRef,
    loadFile,
    connectSftp: remoteConn.connectSftp,
    manualReconnect: remoteConn.manualReconnect,
    reconnectAndReload: remoteConn.reconnectAndReload,
    handleSave,
    requestUnlockWithSudo,
    confirmPendingSudoAction,
    setLineEnding,
    toggleEol,
  };
}
