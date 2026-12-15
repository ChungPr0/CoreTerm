import { useCallback, useEffect, useRef, useState } from "react";
import type { EditorView } from "@codemirror/view";
import { LOCAL_HOST_ID, SFTP_AUTH_BLOCKED_RE, SFTP_DISCONNECT_RE } from "@/shared/defaults";
import { useAutoReconnect } from "@/shared/hooks/useAutoReconnect";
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
  const [connecting, setConnecting] = useState(false);
  const [authBlocked, setAuthBlocked] = useState(false);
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
  const [manualResetSeq, setManualResetSeq] = useState(0);
  const [eol, setEol] = useState<EditorLineEnding>("LF");
  const [savedEol, setSavedEol] = useState<EditorLineEnding>("LF");
  const [confirmDiscard, setConfirmDiscard] = useState<EditorDiscardAction>(null);

  const isRemote = file.kind === "remote";
  const isRemoteConnecting = isRemote && (connecting || tab.state === "CONNECTING");
  const isRemoteOffline =
    isRemote &&
    !connecting &&
    (tab.state === "DISCONNECTED" || tab.state === "ERROR" || tab.state === "AUTH_FAILED");
  const isRemoteRetryableOffline =
    isRemote && !connecting && (tab.state === "DISCONNECTED" || tab.state === "ERROR");
  const isAutoReconnect = Boolean(
    isRemote &&
    tab.hostId !== LOCAL_HOST_ID &&
    tab.canAutoReconnect !== false &&
    tab.autoReconnect &&
    !authBlocked &&
    tab.state !== "AUTH_FAILED"
  );
  const effectiveReadonly = fileReadonly || userReadonly;

  const mountedRef = useRef(true);
  const alertRef = useRef(alert);
  alertRef.current = alert;
  const tRef = useRef(t);
  tRef.current = t;
  const savedDocRef = useRef<string>("");
  const savedEolRef = useRef<EditorLineEnding>("LF");
  const eolRef = useRef<EditorLineEnding>("LF");
  const savingRef = useRef(false);
  const sudoModeRef = useRef(sudoMode);
  const readonlyRef = useRef(false);
  const userReadonlyRef = useRef(userReadonly);
  const hasLoadedRef = useRef(false);
  const loadErrorRef = useRef<string | null>(null);
  const lastErrRef = useRef<string | null>(null);
  const connectSeqRef = useRef(0);
  const connectingSeqRef = useRef(0);
  const loadSeqRef = useRef(0);
  const forceReloadNextRef = useRef(false);
  const retryModeNextRef = useRef(false);
  const connectRef = useRef<(reloadAfter: boolean, isRetry?: boolean) => Promise<boolean>>(
    async () => false
  );
  const prevReconnectTokenRef = useRef(tab.reconnectToken);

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
      if (isRemote) {
        void sftpApi.sftpDisconnect(tab.tabId).catch(() => {});
      }
    };
  }, [isRemote, tab.tabId]);

  useEffect(() => {
    if (!isRemote) return;
    let active = true;
    let unlisten: (() => void) | null = null;
    void sftpApi
      .onSftpStatus((ev) => {
        if (!active || ev.tab_id !== tab.tabId) return;
        if (
          connectingSeqRef.current !== 0 &&
          (ev.state === "ERROR" || ev.state === "DISCONNECTED")
        ) {
          return;
        }
        if (connectingSeqRef.current === 0 && ev.state === "ERROR" && ev.error_message) {
          if (SFTP_AUTH_BLOCKED_RE.test(ev.error_message)) {
            setAuthBlocked(true);
          }
          if (hasLoadedRef.current && lastErrRef.current !== ev.error_message) {
            lastErrRef.current = ev.error_message;
            alertRef.current.error(formatLocalizedError(ev.error_message, tRef.current));
          }
        }
        useTabsStore.getState().setSftpState(tab.tabId, ev.state);
      })
      .then((fn) => {
        if (!active) fn();
        else unlisten = fn;
      });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [isRemote, tab.tabId]);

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

  const connectSftp = useCallback(
    async (reloadAfter: boolean, isRetry = false): Promise<boolean> => {
      if (!isRemote || tab.hostId === LOCAL_HOST_ID) return false;
      const seq = ++connectSeqRef.current;
      connectingSeqRef.current = seq;
      const isStale = () => !mountedRef.current || connectSeqRef.current !== seq;

      setConnecting(true);
      if (!hasLoadedRef.current && !isRetry) {
        setLoading(true);
        setLoadError(null);
      }
      useTabsStore.getState().setSftpState(tab.tabId, "CONNECTING");

      try {
        await sftpApi.sftpConnect(tab.tabId, tab.hostId);
        if (isStale()) return false;

        setAuthBlocked(false);
        lastErrRef.current = null;
        setConnecting(false);
        useTabsStore.getState().setSftpState(tab.tabId, "CONNECTED");
        if (reloadAfter || !hasLoadedRef.current) {
          await loadFile(isRetry);
        }
        return true;
      } catch (err) {
        if (isStale()) return false;
        const rawMsg = extractRawErrorMessage(err);
        if (SFTP_AUTH_BLOCKED_RE.test(rawMsg)) {
          setAuthBlocked(true);
        }
        setConnecting(false);
        setLoading(false);
        setRetrying(false);
        useTabsStore.getState().setSftpState(tab.tabId, "ERROR");
        const localized = formatLocalizedError(err, t);
        if (!hasLoadedRef.current) {
          setLoadError(localized);
          setLoadErrDisconnected(true);
        } else if (!rawMsg || lastErrRef.current !== rawMsg) {
          lastErrRef.current = rawMsg || "ERROR";
          alert.error(localized);
        }
        return false;
      } finally {
        if (connectingSeqRef.current === seq) {
          connectingSeqRef.current = 0;
        }
      }
    },
    [alert, isRemote, loadFile, t, tab.hostId, tab.tabId]
  );

  connectRef.current = connectSftp;

  useEffect(() => {
    setAuthBlocked(false);
    lastErrRef.current = null;
    sudoModeRef.current = Boolean(file.initialSudo);
    setSudoMode(Boolean(file.initialSudo));
    setPendingSudoAction(null);
    setLoadErrPermissionDenied(false);
    onSetFileReadonly(false);
    const timer = window.setTimeout(() => {
      if (!mountedRef.current) return;
      if (isRemote) void connectRef.current(true);
      else void loadFile();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      connectSeqRef.current += 1;
      loadSeqRef.current += 1;
      onDestroyEditor();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.kind, file.path]);

  useEffect(() => {
    if (tab.reconnectToken > prevReconnectTokenRef.current) {
      prevReconnectTokenRef.current = tab.reconnectToken;
      if (isRemote) {
        if (tab.reconnectSource !== "auto") {
          setAuthBlocked(false);
          lastErrRef.current = null;
        }
        const forceReload = forceReloadNextRef.current;
        forceReloadNextRef.current = false;
        const retryMode = retryModeNextRef.current;
        retryModeNextRef.current = false;
        void connectRef.current(
          forceReload || !hasLoadedRef.current,
          retryMode || Boolean(loadErrorRef.current)
        );
      }
    }
  }, [isRemote, tab.reconnectToken, tab.reconnectSource]);

  useAutoReconnect({
    enabled: isAutoReconnect,
    connected: isRemote && !connecting && tab.state === "ONLINE",
    disconnected: isRemoteRetryableOffline,
    paused: pauseAutoReconnect,
    resetToken: manualResetSeq,
    intervalSec: tab.reconnectIntervalSec,
    onReconnect: () => {
      useTabsStore.getState().bumpReconnectToken(tab.tabId, "auto");
    },
  });

  const manualReconnect = useCallback(
    (source: "tab" | "banner" = "banner") => {
      if (!isRemote || tab.hostId === LOCAL_HOST_ID) return;
      setAuthBlocked(false);
      lastErrRef.current = null;
      setManualResetSeq((n) => n + 1);
      useTabsStore.getState().bumpReconnectToken(tab.tabId, source);
    },
    [isRemote, tab.hostId, tab.tabId]
  );

  const reconnectAndReload = useCallback(
    (isRetry = false) => {
      if (!isRemote || tab.hostId === LOCAL_HOST_ID) return;
      setAuthBlocked(false);
      lastErrRef.current = null;
      forceReloadNextRef.current = true;
      retryModeNextRef.current = isRetry;
      setManualResetSeq((n) => n + 1);
      useTabsStore.getState().bumpReconnectToken(tab.tabId, "tab");
    },
    [isRemote, tab.hostId, tab.tabId]
  );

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
    connecting,
    authBlocked,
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
    isRemoteConnecting,
    isRemoteOffline,
    isAutoReconnect,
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
    connectSftp,
    manualReconnect,
    reconnectAndReload,
    handleSave,
    requestUnlockWithSudo,
    confirmPendingSudoAction,
    setLineEnding,
    toggleEol,
  };
}
