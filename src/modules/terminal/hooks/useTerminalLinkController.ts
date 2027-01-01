import { useCallback, useEffect, useRef, useState } from "react";
import type { Terminal } from "@xterm/xterm";
import { LOCAL_HOST_ID } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import type { TerminalTabItem } from "@/shared/types/ipc";
import { useAlert } from "@/shared/ui";
import { formatLocalizedError } from "@/shared/utils/formatError";
import { localParent, normalizeEditorPathKey, pathBaseName, posixParent } from "@/shared/utils/path";
import { getShortcutChord, splitShortcutChord } from "@/shared/utils/shortcuts";
import { localFsApi } from "@/modules/files";
import { useSettingsStore } from "@/modules/settings";
import { sftpApi } from "@/modules/sftp";
import { useTabsStore, windowApi } from "@/modules/workspace";
import {
  buildTerminalLinkPopoverActions,
  type TerminalLinkPopoverState,
} from "../components/TerminalLinkPopover";
import {
  orderCwdCandidates,
  resolveTerminalPath,
  scanPromptCwdFromBuffer,
} from "../utils/terminalCwd";
import type { TerminalLinkActivation } from "../utils/terminalInteraction";

let localHomeDirPromise: Promise<string> | null = null;

function getCachedLocalHomeDir(): Promise<string> {
  if (!localHomeDirPromise) {
    localHomeDirPromise = localFsApi.localHomeDir().catch(() => "");
  }
  return localHomeDirPromise;
}

/** Reuses an open Local Explorer tab already showing `targetDir`, or opens a new Explorer tab. */
export function openOrFocusLocalExplorer(targetDir: string): string {
  const store = useTabsStore.getState();
  const targetKey = normalizeEditorPathKey("local", targetDir);
  const existing = store.tabs.find(
    (item) =>
      item.tabKind === "explorer" &&
      normalizeEditorPathKey("local", item.hostSubtitle || item.initialCwd || "") === targetKey
  );
  if (existing) {
    store.setActiveTabId(existing.tabId);
    return existing.tabId;
  }
  return store.openExplorerTab(targetDir);
}

interface UseTerminalLinkControllerOpts {
  tab: TerminalTabItem;
  isActive: boolean;
  terminalRef: React.MutableRefObject<Terminal | null>;
  oscCwdRef: React.MutableRefObject<string | null>;
}

export function useTerminalLinkController({
  tab,
  isActive,
  terminalRef,
  oscCwdRef,
}: UseTerminalLinkControllerOpts) {
  const { t } = useI18n();
  const alert = useAlert();
  const [linkPopover, setLinkPopover] = useState<TerminalLinkPopoverState | null>(null);
  const activationSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const isLocal = tab.hostId === LOCAL_HOST_ID;

  useEffect(() => {
    mountedRef.current = true;
    if (isLocal) {
      void getCachedLocalHomeDir();
    }
    return () => {
      mountedRef.current = false;
      activationSeqRef.current += 1;
    };
  }, [isLocal]);

  useEffect(() => {
    if (!isActive) {
      setLinkPopover(null);
    }
  }, [isActive]);

  const closeLinkPopover = useCallback(() => {
    setLinkPopover(null);
  }, []);

  const handleActivateLink = useCallback(
    async ({ link, event, bufferLineNumber, action }: TerminalLinkActivation) => {
      const seq = ++activationSeqRef.current;
      const clientX = event.clientX;
      const clientY = event.clientY;
      const isStale = () => !mountedRef.current || activationSeqRef.current !== seq;
      const getLinkKeycaps = () => {
        const kb = useSettingsStore.getState().settings.keybindings;
        return {
          primaryKeycaps: splitShortcutChord(getShortcutChord("termOpenLink", kb)),
          externalKeycaps: splitShortcutChord(getShortcutChord("termOpenLinkExternal", kb)),
        };
      };

      if (link.kind === "url") {
        const openBrowser = () => {
          void windowApi
            .windowOpenUrl(link.url)
            .catch((err) => alert.error(formatLocalizedError(err, t)));
        };
        if (action !== "menu") {
          setLinkPopover(null);
          openBrowser();
          return;
        }
        setLinkPopover({
          x: clientX,
          y: clientY,
          target: link.url,
          copyText: link.url,
          actions: buildTerminalLinkPopoverActions({
            kind: "url",
            t,
            ...getLinkKeycaps(),
            onOpenBrowser: openBrowser,
          }),
        });
        return;
      }

      const term = terminalRef.current;
      const liveTab = useTabsStore.getState().tabs.find((item) => item.tabId === tab.tabId) ?? tab;
      const promptCwd = term
        ? scanPromptCwdFromBuffer(term.buffer.active, bufferLineNumber - 1, isLocal)
        : null;
      const cwdCandidates = orderCwdCandidates({
        promptCwd,
        oscCwd: oscCwdRef.current,
        initialCwd: liveTab.initialCwd,
      });
      const primaryCwd = cwdCandidates[0] ?? null;

      if (isLocal) {
        const homeDir = await getCachedLocalHomeDir();
        if (isStale()) return;

        const fallbackResolved = resolveTerminalPath(link.path, {
          isLocal: true,
          cwd: primaryCwd,
          homeDir,
          fallbackCwd: liveTab.initialCwd,
        });

        let info = await localFsApi
          .localInspectPath(fallbackResolved, primaryCwd)
          .catch(() => null);

        // Retry with secondary CWD candidates (e.g. live OSC CWD when prompt is minimal or stale).
        if (!info?.exists) {
          for (const candidateCwd of cwdCandidates.slice(1)) {
            if (isStale()) return;
            const candidateResolved = resolveTerminalPath(link.path, {
              isLocal: true,
              cwd: candidateCwd,
              homeDir,
              fallbackCwd: liveTab.initialCwd,
            });
            const retryInfo = await localFsApi
              .localInspectPath(candidateResolved, candidateCwd)
              .catch(() => null);
            if (retryInfo?.exists) {
              info = retryInfo;
              break;
            }
          }
        }
        if (isStale()) return;

        const targetPath = info?.resolved_path || fallbackResolved;
        const isDir = info ? (info.exists ? info.is_dir : link.isExplicitDir) : link.isExplicitDir;
        const parentDir =
          info?.parent_dir || (isDir ? targetPath : localParent(targetPath));

        const openEditor = () => {
          useTabsStore.getState().openEditorTab(
            {
              kind: "local",
              path: targetPath,
              name: pathBaseName(targetPath) || targetPath,
              hostLabel: t("files.local_pane"),
              targetLine: link.line,
              targetCol: link.col,
            },
            LOCAL_HOST_ID
          );
        };
        const openExplorer = () => {
          openOrFocusLocalExplorer(isDir ? targetPath : parentDir);
        };
        const openDefaultApp = () => {
          void windowApi
            .windowOpenWithDefaultApp(targetPath)
            .catch((err) => alert.error(formatLocalizedError(err, t)));
        };
        const revealInExplorer = () => {
          void windowApi
            .windowRevealInExplorer(targetPath)
            .catch((err) => alert.error(formatLocalizedError(err, t)));
        };

        if (action === "primary") {
          setLinkPopover(null);
          if (isDir) openExplorer();
          else openEditor();
          return;
        }
        if (action === "system_default") {
          setLinkPopover(null);
          if (isDir) revealInExplorer();
          else openDefaultApp();
          return;
        }

        const locationSuffix = link.line
          ? link.col
            ? `:${link.line}:${link.col}`
            : `:${link.line}`
          : undefined;

        const keycaps = getLinkKeycaps();
        setLinkPopover({
          x: clientX,
          y: clientY,
          target: targetPath,
          pathKind: "local",
          locationSuffix,
          copyText: targetPath,
          actions: isDir
            ? buildTerminalLinkPopoverActions({
                kind: "local_dir",
                t,
                ...keycaps,
                onOpenCoreTermExplorer: openExplorer,
                onRevealInExplorer: revealInExplorer,
              })
            : buildTerminalLinkPopoverActions({
                kind: "local_file",
                t,
                ...keycaps,
                onOpenCoreTermEditor: openEditor,
                onOpenDefaultApp: openDefaultApp,
                onRevealInExplorer: revealInExplorer,
              }),
        });
        return;
      }

      // Remote SSH terminal tab
      const resolvedRemote = resolveTerminalPath(link.path, {
        isLocal: false,
        cwd: primaryCwd,
      });

      let targetPath = resolvedRemote;
      let isDir = link.isExplicitDir;
      let parentDir = isDir ? targetPath : posixParent(targetPath);

      if (liveTab.sftpState === "CONNECTED") {
        let stat = await sftpApi.sftpStat(liveTab.tabId, resolvedRemote).catch(() => null);
        if (!stat?.exists) {
          for (const candidateCwd of cwdCandidates.slice(1)) {
            if (isStale()) return;
            const candidateResolved = resolveTerminalPath(link.path, {
              isLocal: false,
              cwd: candidateCwd,
            });
            const retryStat = await sftpApi
              .sftpStat(liveTab.tabId, candidateResolved)
              .catch(() => null);
            if (retryStat?.exists) {
              stat = retryStat;
              break;
            }
          }
        }
        if (isStale()) return;

        if (stat) {
          targetPath = stat.resolved_path || resolvedRemote;
          isDir = stat.exists ? stat.is_dir : link.isExplicitDir;
          parentDir = stat.parent_dir || (isDir ? targetPath : posixParent(targetPath));
        }
      }

      const hostLabel = liveTab.title.replace(/^SFTP:\s*/i, "") || liveTab.hostSubtitle;
      const openRemoteEditor = () => {
        useTabsStore.getState().openEditorTab(
          {
            kind: "remote",
            path: targetPath,
            name: pathBaseName(targetPath) || targetPath,
            hostLabel,
            targetLine: link.line,
            targetCol: link.col,
          },
          liveTab.hostId,
          {
            canAutoReconnect: liveTab.canAutoReconnect,
            autoReconnect: liveTab.autoReconnect,
            reconnectIntervalSec: liveTab.reconnectIntervalSec,
          }
        );
      };
      const openSftpPanel = () => {
        useTabsStore.getState().openSftpSplitAtDir(liveTab.tabId, isDir ? targetPath : parentDir);
      };

      if (action === "primary") {
        setLinkPopover(null);
        if (isDir) openSftpPanel();
        else openRemoteEditor();
        return;
      }
      if (action === "system_default") {
        setLinkPopover(null);
        openSftpPanel();
        return;
      }

      const locationSuffix = link.line
        ? link.col
          ? `:${link.line}:${link.col}`
          : `:${link.line}`
        : undefined;

      const keycaps = getLinkKeycaps();
      setLinkPopover({
        x: clientX,
        y: clientY,
        target: targetPath,
        pathKind: "remote",
        locationSuffix,
        copyText: targetPath,
        actions: isDir
          ? buildTerminalLinkPopoverActions({
              kind: "remote_dir",
              t,
              ...keycaps,
              onOpenSftpPanel: openSftpPanel,
            })
          : buildTerminalLinkPopoverActions({
              kind: "remote_file",
              t,
              ...keycaps,
              onOpenRemoteEditor: openRemoteEditor,
              onOpenSftpPanel: openSftpPanel,
            }),
      });
    },
    [alert, isLocal, oscCwdRef, t, tab, terminalRef]
  );

  return {
    linkPopover,
    closeLinkPopover,
    handleActivateLink,
  };
}
