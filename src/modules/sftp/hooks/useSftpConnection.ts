import { useCallback, useEffect, useRef, useState } from "react";
import { LOCAL_HOST_ID, SFTP_AUTH_BLOCKED_RE, SFTP_DISCONNECT_RE } from "@/shared/defaults";
import { useAutoReconnect } from "@/shared/hooks/useAutoReconnect";
import { useTabsStore } from "@/modules/workspace/hooks/useTabsStore";
import {
  toRemoteItem,
  useDirectoryBrowser,
  useLocalDrives,
  type DirectoryBrowser,
} from "@/modules/files";
import {
  extractRawErrorMessage,
  isSftpPermissionDeniedError,
  isSudoCancelledError,
} from "@/shared/utils/formatError";
import { normPosix, posixParent } from "@/shared/utils/path";
import { sftpApi } from "../api/sftpApi";
import type { SftpActionSudoPrompt } from "../components/SudoTransferModal";
import type { LocalDriveDto, SftpConnectionState, SftpTransferJobDto } from "../types";

interface UseSftpRemoteBrowserOptions {
  tabId: string;
  markDisconnectRef: React.MutableRefObject<() => void>;
  onError: (err: unknown) => void;
  onRequestSudoPrompt: (prompt: SftpActionSudoPrompt) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
}

export function useSftpRemoteBrowser({
  tabId,
  markDisconnectRef,
  onError,
  onRequestSudoPrompt,
  t,
}: UseSftpRemoteBrowserOptions): DirectoryBrowser {
  const sudoReadDirsRef = useRef<Set<string>>(new Set());
  const lastRemoteListTargetRef = useRef<string>("");

  const remote = useDirectoryBrowser({
    defaultHome: "",
    parentPath: posixParent,
    fetchDir: async (path) => {
      const norm = normPosix(path) || "/";
      lastRemoteListTargetRef.current = norm;
      const useSudo = sudoReadDirsRef.current.has(norm);
      const res = await sftpApi.sftpListDir(tabId, path, useSudo);
      return { path: res.path, items: res.entries.map(toRemoteItem) };
    },
    onError: (err) => {
      if (SFTP_DISCONNECT_RE.test(extractRawErrorMessage(err))) {
        markDisconnectRef.current();
      }
      if (isSudoCancelledError(err)) return;
      const attemptedPath = lastRemoteListTargetRef.current;
      if (
        attemptedPath &&
        !sudoReadDirsRef.current.has(attemptedPath) &&
        isSftpPermissionDeniedError(err)
      ) {
        onRequestSudoPrompt({
          title: t("sftp.sudo_prompt_title"),
          description: t("sftp.sudo_list_dir_desc"),
          targetPath: attemptedPath,
          onConfirm: async () => {
            try {
              const res = await sftpApi.sftpListDir(tabId, attemptedPath, true);
              sudoReadDirsRef.current.add(normPosix(res.path) || "/");
              sudoReadDirsRef.current.add(attemptedPath);
              void remote.loadDir(res.path);
            } catch (retryErr) {
              if (!isSudoCancelledError(retryErr)) {
                onError(retryErr);
              }
            }
          },
        });
        return;
      }
      onError(err);
    },
  });

  return remote;
}

interface UseSftpConnectionOptions {
  tabId: string;
  hostId: string;
  initialCwd?: string;
  reconnectToken: number;
  reconnectSource?: "tab" | "auto" | "banner";
  isSplit?: boolean;
  autoReconnect?: boolean;
  canAutoReconnect?: boolean;
  pauseAutoReconnect?: boolean;
  reconnectIntervalSec?: number;
  remoteBrowser: DirectoryBrowser;
  localBrowser: DirectoryBrowser;
  enabled?: boolean;
  onSftpState?: (tabId: string, state: SftpConnectionState) => void;
  onHydrateJobs: (jobs: SftpTransferJobDto[]) => void;
  onError: (err: unknown) => void;
}

export function useSftpConnection({
  tabId,
  hostId,
  initialCwd,
  reconnectToken,
  reconnectSource,
  isSplit = false,
  autoReconnect,
  canAutoReconnect,
  pauseAutoReconnect = false,
  reconnectIntervalSec,
  remoteBrowser,
  localBrowser,
  enabled = true,
  onSftpState,
  onHydrateJobs,
  onError,
}: UseSftpConnectionOptions) {
  const [connState, setConnState] = useState<SftpConnectionState>(
    enabled ? "CONNECTING" : "DISCONNECTED"
  );
  const [authBlocked, setAuthBlocked] = useState(false);
  const [remoteDrives, setRemoteDrives] = useState<LocalDriveDto[]>([]);

  const {
    drives: localDrives,
    loadInitialLocalFs: loadLocalFs,
    refreshDrives: refreshLocalDrives,
    refreshLocalFs,
  } = useLocalDrives(localBrowser);

  const mountedRef = useRef(true);
  const connStateRef = useRef(connState);
  const connectAttemptRef = useRef(0);
  const connectingAttemptRef = useRef(0);
  const reconnectTokenRef = useRef(reconnectToken);
  const lastErrRef = useRef<string | null>(null);

  const remoteRef = useRef(remoteBrowser);
  const initialCwdRef = useRef(initialCwd);
  const onSftpStateRef = useRef(onSftpState);
  const onHydrateJobsRef = useRef(onHydrateJobs);
  const onErrorRef = useRef(onError);

  connStateRef.current = connState;
  remoteRef.current = remoteBrowser;
  initialCwdRef.current = initialCwd;
  onSftpStateRef.current = onSftpState;
  onHydrateJobsRef.current = onHydrateJobs;
  onErrorRef.current = onError;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (hostId !== LOCAL_HOST_ID) {
        void sftpApi.sftpDisconnect(tabId).catch(() => {});
      }
    };
  }, [hostId, tabId]);

  const markDisconnectedOnError = useCallback(() => {
    setConnState("ERROR");
    onSftpStateRef.current?.(tabId, "ERROR");
  }, [tabId]);

  const connectSftp = useCallback(async () => {
    if (hostId === LOCAL_HOST_ID) return;
    const attempt = ++connectAttemptRef.current;
    connectingAttemptRef.current = attempt;
    const isStale = () => !mountedRef.current || connectAttemptRef.current !== attempt;

    setConnState("CONNECTING");
    onSftpStateRef.current?.(tabId, "CONNECTING");

    try {
      const ack = await sftpApi.sftpConnect(tabId, hostId);
      if (isStale()) return;

      setAuthBlocked(false);
      lastErrRef.current = null;
      setRemoteDrives(ack.drives ?? []);
      const safeHome = ack.home_path || "";
      if (safeHome) {
        remoteRef.current.setHomeDir(safeHome);
      }
      setConnState("CONNECTED");
      onSftpStateRef.current?.(tabId, "CONNECTED");

      const pendingNav = useTabsStore.getState().pendingRemoteNavByTab[tabId];
      const targetRemote =
        pendingNav?.path ||
        initialCwdRef.current?.trim() ||
        remoteRef.current.cwdRef.current ||
        ack.cwd ||
        safeHome;
      const existingJobs = await sftpApi
        .sftpListTransfers(tabId)
        .catch(() => [] as SftpTransferJobDto[]);
      if (isStale()) return;

      onHydrateJobsRef.current(existingJobs);
      if (targetRemote) {
        if (pendingNav) {
          useTabsStore.getState().consumePendingRemoteNav(tabId, pendingNav.seq);
        }
        await remoteRef.current.loadDir(targetRemote, isStale);
      }
    } catch (err) {
      if (isStale()) return;
      const rawMsg = extractRawErrorMessage(err);
      if (SFTP_AUTH_BLOCKED_RE.test(rawMsg)) {
        setAuthBlocked(true);
      }
      setConnState("ERROR");
      onSftpStateRef.current?.(tabId, "ERROR");
      if (!rawMsg || lastErrRef.current !== rawMsg) {
        lastErrRef.current = rawMsg || "ERROR";
        onErrorRef.current(err);
      }
    } finally {
      if (connectingAttemptRef.current === attempt) {
        connectingAttemptRef.current = 0;
      }
    }
  }, [tabId, hostId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (mountedRef.current) void loadLocalFs();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadLocalFs]);

  useEffect(() => {
    if (!enabled) {
      setConnState("DISCONNECTED");
      onSftpStateRef.current?.(tabId, "DISCONNECTED");
      if (hostId !== LOCAL_HOST_ID) {
        void sftpApi.sftpDisconnect(tabId).catch(() => {});
      }
      return;
    }

    setAuthBlocked(false);
    lastErrRef.current = null;
    const timer = window.setTimeout(() => {
      if (mountedRef.current) void connectSftp();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      connectAttemptRef.current += 1;
    };
  }, [enabled, connectSftp, hostId, tabId]);

  useEffect(() => {
    if (!enabled) {
      reconnectTokenRef.current = reconnectToken;
      return;
    }
    if (reconnectTokenRef.current === reconnectToken) return;
    reconnectTokenRef.current = reconnectToken;
    if (reconnectSource !== "auto") {
      setAuthBlocked(false);
      lastErrRef.current = null;
    }
    void connectSftp();
  }, [enabled, reconnectToken, reconnectSource, connectSftp]);

  const sftpOffline = connState === "DISCONNECTED" || connState === "ERROR";

  useAutoReconnect({
    enabled:
      enabled &&
      hostId !== LOCAL_HOST_ID &&
      canAutoReconnect !== false &&
      Boolean(autoReconnect) &&
      !authBlocked,
    connected: connState === "CONNECTED",
    disconnected: sftpOffline,
    paused: pauseAutoReconnect,
    intervalSec: reconnectIntervalSec,
    onReconnect: () => {
      if (isSplit) {
        void connectSftp();
      } else {
        useTabsStore.getState().bumpReconnectToken(tabId, "auto");
      }
    },
  });

  const clearErrorDedup = useCallback(() => {
    lastErrRef.current = null;
  }, []);

  const handleStatus = useCallback(
    (state: SftpConnectionState, _cwd?: string | null, err?: string | null) => {
      if (
        connectingAttemptRef.current !== 0 &&
        (state === "ERROR" || state === "DISCONNECTED")
      ) {
        return;
      }
      setConnState(state);
      onSftpStateRef.current?.(tabId, state);
      if (err && connectingAttemptRef.current === 0) {
        onErrorRef.current(err);
      }
    },
    [tabId]
  );

  return {
    connState,
    connStateRef,
    sftpOffline,
    authBlocked,
    localDrives,
    remoteDrives,
    setAuthBlocked,
    clearErrorDedup,
    connectSftp,
    loadLocalFs,
    refreshLocalDrives,
    refreshLocalFs,
    handleStatus,
    markDisconnectedOnError,
  };
}
