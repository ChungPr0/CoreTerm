import { LOCAL_HOST_ID, SFTP_SPLIT_RATIO_DEFAULT } from "@/shared/defaults";
import type { EditorTabMeta, SettingsCategoryId, ShellProfile, TerminalTabItem } from "@/shared/types/ipc";
import { normalizeEditorPathKey, pathBaseName } from "@/shared/utils/path";
import { isAutoReconnectAllowed, type HostFullConfigDto } from "@/modules/hosts";
import type { NewTabPosition } from "@/modules/settings";
import { createLocalTab, DEFAULT_LOCAL_SHELL, isLocalTerminalTab, isTerminalTab } from "./tabHelpers";

export type TabDisposeCallback = (tab: TerminalTabItem, hadSftp: boolean) => void;

export interface TabCollectionSlice {
  tabs: TerminalTabItem[];
  activeTabId: string | null;
  renamingTabId: string | null;
  openedSftpTabs: Record<string, boolean>;
  sftpModalByTab: Record<string, boolean>;
  editorCloseSeqByTab: Record<string, number>;
}

export function insertTabByPosition(
  tabs: TerminalTabItem[],
  activeTabId: string | null,
  newTab: TerminalTabItem,
  position: NewTabPosition
): TerminalTabItem[] {
  if (position === "after_current" && activeTabId) {
    const idx = tabs.findIndex((t) => t.tabId === activeTabId);
    if (idx >= 0) {
      const next = [...tabs];
      next.splice(idx + 1, 0, newTab);
      return next;
    }
  }
  return [...tabs, newTab];
}

export function findExistingEditorTab(
  tabs: TerminalTabItem[],
  meta: EditorTabMeta,
  resolvedHostId: string
): TerminalTabItem | undefined {
  const targetKey = normalizeEditorPathKey(meta.kind, meta.path);
  return tabs.find(
    (t) =>
      t.tabKind === "editor" &&
      t.editorFile?.kind === meta.kind &&
      t.hostId === resolvedHostId &&
      normalizeEditorPathKey(t.editorFile.kind, t.editorFile.path) === targetKey
  );
}

export interface EditorReconnectConfig {
  canAutoReconnect?: boolean;
  autoReconnect?: boolean;
  reconnectIntervalSec?: number;
}

export function buildNewEditorTab(
  tabId: string,
  meta: EditorTabMeta,
  resolvedHostId: string,
  reconnectConfig?: EditorReconnectConfig
): TerminalTabItem {
  const isRemote = meta.kind === "remote";
  const canAutoReconnect = isRemote ? reconnectConfig?.canAutoReconnect : false;
  const autoReconnect =
    isRemote && canAutoReconnect !== false ? Boolean(reconnectConfig?.autoReconnect) : false;
  return {
    tabId,
    hostId: resolvedHostId,
    title: meta.name,
    hostSubtitle: meta.path,
    state: isRemote ? "CONNECTING" : "ONLINE",
    ...(isRemote ? { sftpState: "CONNECTING" as const } : {}),
    errorMessage: null,
    reconnectToken: 0,
    canAutoReconnect,
    autoReconnect,
    reconnectIntervalSec: isRemote ? (reconnectConfig?.reconnectIntervalSec ?? 2) : 2,
    tabKind: "editor",
    editorFile: {
      ...meta,
      dirty: false,
      ...(meta.targetLine !== undefined ? { jumpSeq: meta.jumpSeq ?? 1 } : {}),
    },
  };
}

export function buildSettingsTab(
  tabId: string,
  section?: SettingsCategoryId
): TerminalTabItem {
  return {
    tabId,
    hostId: LOCAL_HOST_ID,
    title: "Settings",
    hostSubtitle: "CoreTerm",
    state: "ONLINE",
    errorMessage: null,
    reconnectToken: 0,
    canAutoReconnect: false,
    autoReconnect: false,
    reconnectIntervalSec: 2,
    tabKind: "settings",
    ...(section ? { settingsSection: section } : {}),
  };
}

export function buildMcpTab(tabId: string): TerminalTabItem {
  return { ...buildSettingsTab(tabId), title: "MCP", tabKind: "mcp" };
}

export function buildExplorerTab(tabId: string, initialCwd?: string): TerminalTabItem {
  const trimmed = initialCwd?.trim();
  return {
    tabId,
    hostId: LOCAL_HOST_ID,
    title: trimmed ? pathBaseName(trimmed) || trimmed : "Explorer",
    hostSubtitle: trimmed || "Local",
    ...(trimmed ? { initialCwd: trimmed } : {}),
    state: "ONLINE",
    errorMessage: null,
    reconnectToken: 0,
    canAutoReconnect: false,
    autoReconnect: false,
    reconnectIntervalSec: 2,
    tabKind: "explorer",
  };
}

export function applyCloseTab(
  state: TabCollectionSlice,
  tabId: string,
  onDispose?: TabDisposeCallback
): { next: TabCollectionSlice; emptied: boolean } | null {
  const target = state.tabs.find((t) => t.tabId === tabId);
  const hadSftp = Boolean(state.openedSftpTabs[tabId]);
  if (target) onDispose?.(target, hadSftp);

  const idx = state.tabs.findIndex((t) => t.tabId === tabId);
  if (idx === -1) return null;

  const nextOpened = { ...state.openedSftpTabs };
  delete nextOpened[tabId];
  const nextModals = { ...state.sftpModalByTab };
  delete nextModals[tabId];
  const nextEditorClose = { ...state.editorCloseSeqByTab };
  delete nextEditorClose[tabId];

  const nextTabs = state.tabs.filter((t) => t.tabId !== tabId);
  if (nextTabs.length === 0) {
    return {
      emptied: true,
      next: {
        tabs: [],
        activeTabId: null,
        renamingTabId: null,
        openedSftpTabs: nextOpened,
        sftpModalByTab: nextModals,
        editorCloseSeqByTab: nextEditorClose,
      },
    };
  }

  return {
    emptied: false,
    next: {
      tabs: nextTabs,
      activeTabId:
        state.activeTabId === tabId
          ? nextTabs[Math.min(idx, nextTabs.length - 1)].tabId
          : state.activeTabId,
      renamingTabId: state.renamingTabId === tabId ? null : state.renamingTabId,
      openedSftpTabs: nextOpened,
      sftpModalByTab: nextModals,
      editorCloseSeqByTab: nextEditorClose,
    },
  };
}

export function applyCloseOtherTabs(
  state: TabCollectionSlice,
  keepTabId: string,
  onDispose?: TabDisposeCallback
): TabCollectionSlice | null {
  if (!state.tabs.some((t) => t.tabId === keepTabId)) {
    return null;
  }
  const keptTabs: TerminalTabItem[] = [];
  const nextOpened: Record<string, boolean> = {};
  const nextModals: Record<string, boolean> = {};
  const nextEditorClose: Record<string, number> = {};
  let firstDirtyEditorId: string | null = null;

  for (const tab of state.tabs) {
    const isDirtyEditor =
      tab.tabId !== keepTabId && tab.tabKind === "editor" && Boolean(tab.editorFile?.dirty);
    if (tab.tabId === keepTabId || isDirtyEditor) {
      keptTabs.push(tab);
      if (state.openedSftpTabs[tab.tabId]) nextOpened[tab.tabId] = true;
      if (state.sftpModalByTab[tab.tabId]) nextModals[tab.tabId] = true;
      if (state.editorCloseSeqByTab[tab.tabId]) {
        nextEditorClose[tab.tabId] = state.editorCloseSeqByTab[tab.tabId];
      }
      if (isDirtyEditor && !firstDirtyEditorId) {
        firstDirtyEditorId = tab.tabId;
      }
    } else {
      onDispose?.(tab, Boolean(state.openedSftpTabs[tab.tabId]));
    }
  }

  if (firstDirtyEditorId) {
    nextEditorClose[firstDirtyEditorId] = (nextEditorClose[firstDirtyEditorId] ?? 0) + 1;
  }

  const targetActiveId = firstDirtyEditorId ?? keepTabId;
  return {
    tabs: keptTabs,
    openedSftpTabs: nextOpened,
    sftpModalByTab: nextModals,
    editorCloseSeqByTab: nextEditorClose,
    activeTabId: targetActiveId,
    renamingTabId: state.renamingTabId === targetActiveId ? targetActiveId : null,
  };
}

export function applyOpenDirectoryInTab(
  tabs: TerminalTabItem[],
  activeTabId: string | null,
  dir: string,
  opts: {
    defaultShellProfile?: ShellProfile | null;
    isAppElevated: boolean;
    position: NewTabPosition;
  }
): { tabs: TerminalTabItem[]; activeTabId: string } {
  const existingLocal = tabs.find(isLocalTerminalTab);
  const defaultShell =
    opts.defaultShellProfile ?? existingLocal?.shellProfile ?? DEFAULT_LOCAL_SHELL;
  const newTab = createLocalTab(defaultShell, opts.isAppElevated);
  newTab.initialCwd = dir;
  return {
    tabs: insertTabByPosition(tabs, activeTabId, newTab, opts.position),
    activeTabId: newTab.tabId,
  };
}

export function applyOpenLocalFileInTab(
  state: Pick<TabCollectionSlice, "tabs" | "activeTabId">,
  filePath: string,
  hostLabel: string,
  position: NewTabPosition
): { tabs?: TerminalTabItem[]; activeTabId: string; renamingTabId: null } {
  const trimmed = filePath.trim();
  const meta: EditorTabMeta = {
    kind: "local",
    path: trimmed,
    name: pathBaseName(trimmed) || trimmed,
    hostLabel,
  };
  const existing = findExistingEditorTab(state.tabs, meta, LOCAL_HOST_ID);
  if (existing) {
    return { activeTabId: existing.tabId, renamingTabId: null };
  }
  const tabId = crypto.randomUUID();
  const newTab = buildNewEditorTab(tabId, meta, LOCAL_HOST_ID);
  return {
    tabs: insertTabByPosition(state.tabs, state.activeTabId, newTab, position),
    activeTabId: tabId,
    renamingTabId: null,
  };
}

export function applyOpenLaunchFiles(
  tabs: TerminalTabItem[],
  files: string[],
  hostLabel: string,
  replaceInitialLocal?: boolean
): {
  replacedTabId?: string;
  editorTabs?: TerminalTabItem[];
  validFiles: string[];
} {
  const validFiles = files.map((f) => f.trim()).filter(Boolean);
  if (validFiles.length === 0) return { validFiles };

  const canReplaceInitial =
    Boolean(replaceInitialLocal) &&
    tabs.length === 1 &&
    isLocalTerminalTab(tabs[0]);

  if (!canReplaceInitial) {
    return { validFiles };
  }

  const editorTabs: TerminalTabItem[] = [];
  for (const filePath of validFiles) {
    const meta: EditorTabMeta = {
      kind: "local",
      path: filePath,
      name: pathBaseName(filePath) || filePath,
      hostLabel,
    };
    if (findExistingEditorTab(editorTabs, meta, LOCAL_HOST_ID)) continue;
    editorTabs.push(buildNewEditorTab(crypto.randomUUID(), meta, LOCAL_HOST_ID));
  }
  return editorTabs.length > 0
    ? { replacedTabId: tabs[0].tabId, editorTabs, validFiles }
    : { validFiles };
}

export function applyOpenSftpSplitAtDir(
  tabs: TerminalTabItem[],
  openedSftpTabs: Record<string, boolean>,
  pendingRemoteNavByTab: Record<string, { path: string; seq: number }>,
  tabId: string,
  remoteDir: string
): {
  tabs: TerminalTabItem[];
  openedSftpTabs: Record<string, boolean>;
  pendingRemoteNavByTab: Record<string, { path: string; seq: number }>;
} | null {
  const target = tabs.find((t) => t.tabId === tabId);
  if (!target || !isTerminalTab(target) || isLocalTerminalTab(target)) {
    return null;
  }
  const cleanDir = remoteDir.trim();
  if (!cleanDir) return null;
  const prevSeq = pendingRemoteNavByTab[tabId]?.seq ?? 0;
  return {
    openedSftpTabs: openedSftpTabs[tabId]
      ? openedSftpTabs
      : { ...openedSftpTabs, [tabId]: true },
    pendingRemoteNavByTab: {
      ...pendingRemoteNavByTab,
      [tabId]: { path: cleanDir, seq: prevSeq + 1 },
    },
    tabs: tabs.map((tab) =>
      tab.tabId === tabId
        ? {
            ...tab,
            sftpOpen: true,
            sftpSplitRatio: tab.sftpSplitRatio ?? SFTP_SPLIT_RATIO_DEFAULT,
          }
        : tab
    ),
  };
}

export function applyToggleSftpSplit(
  tabs: TerminalTabItem[],
  openedSftpTabs: Record<string, boolean>,
  tabId: string
): { tabs: TerminalTabItem[]; openedSftpTabs: Record<string, boolean> } | null {
  const target = tabs.find((t) => t.tabId === tabId);
  if (!target || !isTerminalTab(target)) {
    return null;
  }
  const willOpen = !target.sftpOpen;
  const isLocal = isLocalTerminalTab(target);
  return {
    openedSftpTabs:
      !isLocal && willOpen && !openedSftpTabs[tabId]
        ? { ...openedSftpTabs, [tabId]: true }
        : openedSftpTabs,
    tabs: tabs.map((tab) =>
      tab.tabId === tabId
        ? {
            ...tab,
            sftpOpen: willOpen,
            ...(!isLocal
              ? { sftpState: willOpen ? tab.sftpState : ("DISCONNECTED" as const) }
              : {}),
            sftpSplitRatio: tab.sftpSplitRatio ?? SFTP_SPLIT_RATIO_DEFAULT,
          }
        : tab
    ),
  };
}

export function applyUpdateSessionAck(
  tabs: TerminalTabItem[],
  tabId: string,
  isAdmin: boolean,
  shellProfile?: ShellProfile | null
): TerminalTabItem[] {
  return tabs.map((tab) => {
    if (tab.tabId !== tabId || !isTerminalTab(tab)) {
      return tab;
    }
    const isLocal = isLocalTerminalTab(tab);
    const shouldSyncTitle =
      shellProfile &&
      isLocal &&
      (!tab.shellProfile || tab.title === "Terminal" || tab.title === tab.shellProfile.name);
    return {
      ...tab,
      isAdmin,
      ...(shellProfile && isLocal ? { shellProfile } : {}),
      ...(shouldSyncTitle && shellProfile ? { title: shellProfile.name } : {}),
    };
  });
}

export function applySetTabShell(
  tabs: TerminalTabItem[],
  tabId: string,
  shellProfile: ShellProfile,
  reconnect: boolean
): TerminalTabItem[] {
  return tabs.map((tab) => {
    if (tab.tabId !== tabId || !isLocalTerminalTab(tab)) {
      return tab;
    }
    const shouldSyncTitle =
      !tab.shellProfile || tab.title === "Terminal" || tab.title === tab.shellProfile.name;
    return {
      ...tab,
      shellProfile,
      ...(shouldSyncTitle ? { title: shellProfile.name } : {}),
      ...(reconnect
        ? {
            state: "CONNECTING" as const,
            errorMessage: null,
            reconnectToken: tab.reconnectToken + 1,
          }
        : {}),
    };
  });
}

export type WindowCloseDecision =
  | { action: "prompt_dirty_editor"; tabId: string }
  | { action: "prompt_multi_tabs"; count: number }
  | { action: "close_now" };

export function planWindowClose(
  tabs: TerminalTabItem[],
  warnCloseMultiTabs: boolean
): WindowCloseDecision {
  const dirtyEditor = tabs.find(
    (t) => t.tabKind === "editor" && Boolean(t.editorFile?.dirty)
  );
  if (dirtyEditor) {
    return { action: "prompt_dirty_editor", tabId: dirtyEditor.tabId };
  }
  if (warnCloseMultiTabs && tabs.length > 1) {
    return { action: "prompt_multi_tabs", count: tabs.length };
  }
  return { action: "close_now" };
}

export function applyOpenEditorTab(
  state: Pick<TabCollectionSlice, "tabs" | "activeTabId" | "openedSftpTabs">,
  meta: EditorTabMeta,
  hostId: string,
  position: NewTabPosition,
  reconnectConfig?: EditorReconnectConfig
): {
  tabId: string;
  patch: Partial<Pick<TabCollectionSlice, "tabs" | "activeTabId" | "renamingTabId" | "openedSftpTabs">>;
} {
  const resolvedHostId = meta.kind === "local" ? LOCAL_HOST_ID : hostId;
  const existing = findExistingEditorTab(state.tabs, meta, resolvedHostId);
  if (existing) {
    if (meta.targetLine !== undefined || meta.targetCol !== undefined) {
      const nextJumpSeq = (existing.editorFile?.jumpSeq ?? 0) + 1;
      return {
        tabId: existing.tabId,
        patch: {
          activeTabId: existing.tabId,
          renamingTabId: null,
          tabs: state.tabs.map((t) =>
            t.tabId === existing.tabId && t.editorFile
              ? {
                  ...t,
                  editorFile: {
                    ...t.editorFile,
                    targetLine: meta.targetLine,
                    targetCol: meta.targetCol,
                    jumpSeq: nextJumpSeq,
                  },
                }
              : t
          ),
        },
      };
    }
    return {
      tabId: existing.tabId,
      patch: { activeTabId: existing.tabId, renamingTabId: null },
    };
  }
  const tabId = crypto.randomUUID();
  const isRemote = meta.kind === "remote";
  const hostTab = isRemote ? state.tabs.find((t) => t.hostId === resolvedHostId) : undefined;
  const newTab = buildNewEditorTab(
    tabId,
    meta,
    resolvedHostId,
    isRemote
      ? {
          canAutoReconnect: reconnectConfig?.canAutoReconnect ?? hostTab?.canAutoReconnect,
          autoReconnect: reconnectConfig?.autoReconnect ?? hostTab?.autoReconnect,
          reconnectIntervalSec:
            reconnectConfig?.reconnectIntervalSec ?? hostTab?.reconnectIntervalSec,
        }
      : undefined
  );
  return {
    tabId,
    patch: {
      tabs: insertTabByPosition(state.tabs, state.activeTabId, newTab, position),
      activeTabId: tabId,
      renamingTabId: null,
      openedSftpTabs: isRemote ? { ...state.openedSftpTabs, [tabId]: true } : state.openedSftpTabs,
    },
  };
}

export function applySyncHostConfig(
  tabs: TerminalTabItem[],
  saved: HostFullConfigDto
): TerminalTabItem[] {
  const canAuto = isAutoReconnectAllowed(saved.auth_method, saved.password_mode);
  return tabs.map((tab) =>
    tab.hostId === saved.id
      ? {
          ...tab,
          canAutoReconnect: canAuto,
          autoReconnect: canAuto ? saved.options.auto_reconnect : false,
          reconnectIntervalSec: saved.options.reconnect_interval_sec,
        }
      : tab
  );
}
