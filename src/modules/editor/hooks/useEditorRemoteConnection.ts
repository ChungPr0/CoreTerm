import { useCallback, useEffect, useRef, useState } from "react";
import { LOCAL_HOST_ID, SFTP_AUTH_BLOCKED_RE } from "@/shared/defaults";
import { useAutoReconnect } from "@/shared/hooks/useAutoReconnect";
import { useI18n } from "@/shared/i18n";
import type { TerminalTabItem } from "@/shared/types/ipc";
import { useAlert } from "@/shared/ui";
import { extractRawErrorMessage, formatLocalizedError } from "@/shared/utils/formatError";
import { sftpApi } from "@/modules/sftp";
import { useTabsStore } from "@/modules/workspace";

interface UseEditorRemoteConnectionOpts {
  tab: TerminalTabItem;
  isRemote: boolean;
  filePath: string;
  pauseAutoReconnect: boolean;
  hasLoadedRef: React.MutableRefObject<boolean>;
  loadErrorRef: React.MutableRefObject<string | null>;
  loadFileRef: React.MutableRefObject<
    (isRetry?: boolean, forceSudo?: boolean) => Promise<void>
  >;
  onStartInitialConnect: () => void;
  onConnectFailed: (localizedError: string, hasLoaded: boolean) => void;
}

export function useEditorRemoteConnection({
  tab,
  isRemote,
  filePath,
  pauseAutoReconnect,
  hasLoadedRef,
  loadErrorRef,
  loadFileRef,
  onStartInitialConnect,
  onConnectFailed,
}: UseEditorRemoteConnectionOpts) {
  const { t } = useI18n();
  const alert = useAlert();

  const [connecting, setConnecting] = useState(false);
  const [authBlocked, setAuthBlocked] = useState(false);
  const [manualResetSeq, setManualResetSeq] = useState(0);

  const mountedRef = useRef(true);
  const alertRef = useRef(alert);
  alertRef.current = alert;
  const tRef = useRef(t);
  tRef.current = t;
  const lastErrRef = useRef<string | null>(null);
  const connectSeqRef = useRef(0);
  const connectingSeqRef = useRef(0);
  const forceReloadNextRef = useRef(false);
  const retryModeNextRef = useRef(false);
  const prevReconnectTokenRef = useRef(tab.reconnectToken);
  const connectRef = useRef<(reloadAfter: boolean, isRetry?: boolean) => Promise<boolean>>(
    async () => false
  );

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
  }, [hasLoadedRef, isRemote, tab.tabId]);

  const connectSftp = useCallback(
    async (reloadAfter: boolean, isRetry = false): Promise<boolean> => {
      if (!isRemote || tab.hostId === LOCAL_HOST_ID) return false;
      const seq = ++connectSeqRef.current;
      connectingSeqRef.current = seq;
      const isStale = () => !mountedRef.current || connectSeqRef.current !== seq;

      setConnecting(true);
      if (!hasLoadedRef.current && !isRetry) {
        onStartInitialConnect();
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
          await loadFileRef.current(isRetry);
        }
        return true;
      } catch (err) {
        if (isStale()) return false;
        const rawMsg = extractRawErrorMessage(err);
        if (SFTP_AUTH_BLOCKED_RE.test(rawMsg)) {
          setAuthBlocked(true);
        }
        setConnecting(false);
        useTabsStore.getState().setSftpState(tab.tabId, "ERROR");
        const localized = formatLocalizedError(err, t);
        if (!hasLoadedRef.current) {
          onConnectFailed(localized, false);
        } else {
          onConnectFailed(localized, true);
          if (!rawMsg || lastErrRef.current !== rawMsg) {
            lastErrRef.current = rawMsg || "ERROR";
            alert.error(localized);
          }
        }
        return false;
      } finally {
        if (connectingSeqRef.current === seq) {
          connectingSeqRef.current = 0;
        }
      }
    },
    [
      alert,
      hasLoadedRef,
      isRemote,
      loadFileRef,
      onConnectFailed,
      onStartInitialConnect,
      t,
      tab.hostId,
      tab.tabId,
    ]
  );

  connectRef.current = connectSftp;

  const resetConnectionCycle = useCallback(() => {
    setAuthBlocked(false);
    lastErrRef.current = null;
  }, []);

  const bumpConnectSeq = useCallback(() => {
    connectSeqRef.current += 1;
  }, []);

  useEffect(() => {
    resetConnectionCycle();
  }, [filePath, isRemote, resetConnectionCycle]);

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
  }, [hasLoadedRef, isRemote, loadErrorRef, tab.reconnectToken, tab.reconnectSource]);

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

  return {
    connecting,
    authBlocked,
    isRemoteConnecting,
    isRemoteOffline,
    isAutoReconnect,
    connectRef,
    connectSftp,
    bumpConnectSeq,
    manualReconnect,
    reconnectAndReload,
  };
}
