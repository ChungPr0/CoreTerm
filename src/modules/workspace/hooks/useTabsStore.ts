import { create } from "zustand";
import { pathBaseName } from "@/shared/utils/path";
import type {
  EditorTabMeta,
  PortForwardStatusDto,
  SessionState,
  SettingsCategoryId,
  SftpConnectionState,
  ShellProfile,
  TerminalTabItem,
} from "@/shared/types/ipc";
import type { HostFullConfigDto } from "@/modules/hosts";
import { useSettingsStore } from "@/modules/settings";
import { hydrateSnapshotTabs, type SavedSessionSnapshot } from "../utils/sessionStorage";
import { createLocalTab, isLocalTerminalTab, sftpToTabState } from "../utils/tabHelpers";
import {
  applyCloseOtherTabs,
  applyCloseTab,
  applyOpenDirectoryInTab,
  applyOpenEditorTab,
  applyOpenLaunchFiles,
  applyOpenLocalFileInTab,
  applyOpenSftpSplitAtDir,
  applySetTabShell,
  applySyncHostConfig,
  applyToggleSftpSplit,
  applyUpdateSessionAck,
  buildExplorerTab,
  buildMcpTab,
  buildSettingsTab,
  insertTabByPosition,
  type EditorReconnectConfig,
  type TabDisposeCallback,
} from "../utils/tabsStoreHelpers";

export type { TabDisposeCallback };

interface TabsStoreState {
  tabs: TerminalTabItem[];
  activeTabId: string | null;
  renamingTabId: string | null;
  isAppElevated: boolean;
  openedSftpTabs: Record<string, boolean>;
  sftpModalByTab: Record<string, boolean>;
  editorCloseSeqByTab: Record<string, number>;
  sftpRefreshSeqByHost: Record<string, number>;
  pendingRemoteNavByTab: Record<string, { path: string; seq: number }>;
  setActiveTabId: (tabId: string | null) => void;
  startRenamingTab: (tabId: string) => void;
  cancelRenamingTab: () => void;
  renameTab: (tabId: string, title: string) => void;
  addTab: (tab: TerminalTabItem) => void;
  openEditorTab: (meta: EditorTabMeta, hostId: string, reconnectConfig?: EditorReconnectConfig) => string;
  openSettingsTab: (section?: SettingsCategoryId) => string;
  openMcpTab: () => string;
  openExplorerTab: (initialCwd?: string) => string;
  setExplorerCwd: (tabId: string, cwd: string) => void;
  setSftpTabCwd: (tabId: string, cwd: string) => void;
  setSettingsSection: (tabId: string, section: SettingsCategoryId) => void;
  setEditorDirty: (tabId: string, dirty: boolean) => void;
  requestEditorClose: (tabId: string) => void;
  bumpSftpRefresh: (hostId: string) => void;
  closeTab: (tabId: string, onDispose?: TabDisposeCallback, onEmpty?: () => void) => void;
  closeOtherTabs: (keepTabId: string, onDispose?: TabDisposeCallback) => void;
  clearAllTabs: (onDispose?: TabDisposeCallback) => void;
  reorderTab: (tabId: string, toIndex: number) => void;
  bumpReconnectToken: (tabId: string, source?: "tab" | "auto" | "banner") => void;
  toggleSftpSplit: (tabId: string) => void;
  openSftpSplitAtDir: (tabId: string, remoteDir: string) => void;
  consumePendingRemoteNav: (tabId: string, seq: number) => void;
  resizeSftpSplit: (tabId: string, ratio: number) => void;
  setSftpModalOpen: (tabId: string, open: boolean) => void;
  setSftpState: (tabId: string, sftpState: SftpConnectionState) => void;
  updateSessionStatus: (
    tabId: string,
    state: SessionState,
    errorMessage: string | null,
    activeForwards: PortForwardStatusDto[]
  ) => void;
  updateSessionAck: (tabId: string, isAdmin: boolean, shellProfile?: ShellProfile | null) => void;
  setTabShell: (tabId: string, shellProfile: ShellProfile, reconnect?: boolean) => void;
  removeTabIfMultiple: (tabId: string) => void;
  toggleAutoReconnect: (tabId: string, enabled: boolean) => void;
  syncHostConfig: (saved: HostFullConfigDto) => void;
  markLocalTabsAdmin: (elevated?: boolean) => void;
  setLaunchDir: (dir: string) => void;
  openDirectoryInTab: (dir: string) => void;
  openLocalFileInTab: (filePath: string, hostLabel: string) => string;
  openLaunchFiles: (
    files: string[],
    hostLabel: string,
    opts?: { replaceInitialLocal?: boolean; onDisposeTab?: (tabId: string) => void }
  ) => void;
  restoreSessionTabs: (
    snapshot: SavedSessionSnapshot,
    opts?: { validHostIds?: Set<string>; isAppElevated?: boolean; onDisposeTab?: (tabId: string) => void }
  ) => boolean;
}

const initialTab = createLocalTab(
  useSettingsStore.getState().settings.defaultShellProfile ?? null
);

let lastOpenDir = "";
let lastOpenDirTime = 0;

function insertTab(tabs: TerminalTabItem[], activeTabId: string | null, newTab: TerminalTabItem): TerminalTabItem[] {
  return insertTabByPosition(tabs, activeTabId, newTab, useSettingsStore.getState().settings.newTabPosition);
}

export const useTabsStore = create<TabsStoreState>((set, get) => ({
  tabs: [initialTab],
  activeTabId: initialTab.tabId,
  renamingTabId: null,
  isAppElevated: false,
  openedSftpTabs: {},
  sftpModalByTab: {},
  editorCloseSeqByTab: {},
  sftpRefreshSeqByHost: {},
  pendingRemoteNavByTab: {},

  setActiveTabId: (tabId) => set({ activeTabId: tabId }),

  startRenamingTab: (tabId) =>
    set((s) => {
      const target = s.tabs.find((t) => t.tabId === tabId);
      return target && isLocalTerminalTab(target)
        ? { renamingTabId: tabId, activeTabId: tabId }
        : s;
    }),

  cancelRenamingTab: () => set({ renamingTabId: null }),

  renameTab: (tabId, rawTitle) =>
    set((s) => {
      const nextTitle = rawTitle.trim();
      const target = s.tabs.find((t) => t.tabId === tabId);
      if (!target || !isLocalTerminalTab(target) || !nextTitle) {
        return s.renamingTabId === tabId ? { renamingTabId: null } : s;
      }
      return {
        renamingTabId: s.renamingTabId === tabId ? null : s.renamingTabId,
        tabs: s.tabs.map((t) => (t.tabId === tabId ? { ...t, title: nextTitle } : t)),
      };
    }),

  addTab: (tab) =>
    set((s) => ({
      tabs: insertTab(s.tabs, s.activeTabId, tab),
      activeTabId: tab.tabId,
      renamingTabId: null,
    })),

  openEditorTab: (meta, hostId, reconnectConfig) => {
    const res = applyOpenEditorTab(
      get(),
      meta,
      hostId,
      useSettingsStore.getState().settings.newTabPosition,
      reconnectConfig
    );
    set(res.patch);
    return res.tabId;
  },

  openSettingsTab: (section) => {
    const existing = get().tabs.find((t) => t.tabKind === "settings");
    if (existing) {
      set((s) => ({
        activeTabId: existing.tabId,
        renamingTabId: null,
        ...(section
          ? {
              tabs: s.tabs.map((t) =>
                t.tabId === existing.tabId ? { ...t, settingsSection: section } : t
              ),
            }
          : {}),
      }));
      return existing.tabId;
    }
    const newTab = buildSettingsTab(crypto.randomUUID(), section);
    set((s) => ({
      tabs: insertTab(s.tabs, s.activeTabId, newTab),
      activeTabId: newTab.tabId,
      renamingTabId: null,
    }));
    return newTab.tabId;
  },

  openMcpTab: () => {
    const existing = get().tabs.find((t) => t.tabKind === "mcp");
    if (existing) {
      set({ activeTabId: existing.tabId, renamingTabId: null });
      return existing.tabId;
    }
    const newTab = buildMcpTab(crypto.randomUUID());
    set((s) => ({
      tabs: insertTab(s.tabs, s.activeTabId, newTab),
      activeTabId: newTab.tabId,
      renamingTabId: null,
    }));
    return newTab.tabId;
  },

  openExplorerTab: (initialCwd) => {
    const newTab = buildExplorerTab(crypto.randomUUID(), initialCwd);
    set((s) => ({
      tabs: insertTab(s.tabs, s.activeTabId, newTab),
      activeTabId: newTab.tabId,
      renamingTabId: null,
    }));
    return newTab.tabId;
  },

  setExplorerCwd: (tabId, cwd) =>
    set((s) => {
      const target = s.tabs.find((t) => t.tabId === tabId);
      if (!target || target.tabKind !== "explorer" || target.hostSubtitle === cwd) {
        return s;
      }
      const nextTitle = pathBaseName(cwd) || cwd;
      return {
        tabs: s.tabs.map((t) =>
          t.tabId === tabId
            ? { ...t, title: nextTitle, hostSubtitle: cwd, initialCwd: cwd }
            : t
        ),
      };
    }),

  setSftpTabCwd: (tabId, cwd) =>
    set((s) => {
      const trimmed = cwd.trim();
      if (!trimmed) return s;
      const target = s.tabs.find((t) => t.tabId === tabId);
      if (!target || target.tabKind !== "sftp" || target.initialCwd === trimmed) {
        return s;
      }
      return {
        tabs: s.tabs.map((t) =>
          t.tabId === tabId ? { ...t, initialCwd: trimmed } : t
        ),
      };
    }),

  setSettingsSection: (tabId, section) =>
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId && t.tabKind === "settings"
          ? { ...t, settingsSection: section }
          : t
      ),
    })),

  setEditorDirty: (tabId, dirty) =>
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.tabId === tabId && t.tabKind === "editor" && t.editorFile
          ? { ...t, editorFile: { ...t.editorFile, dirty } }
          : t
      ),
    })),

  requestEditorClose: (tabId) =>
    set((s) => ({
      activeTabId: tabId,
      editorCloseSeqByTab: { ...s.editorCloseSeqByTab, [tabId]: (s.editorCloseSeqByTab[tabId] ?? 0) + 1 },
    })),

  bumpSftpRefresh: (hostId) =>
    set((s) => ({
      sftpRefreshSeqByHost: { ...s.sftpRefreshSeqByHost, [hostId]: (s.sftpRefreshSeqByHost[hostId] ?? 0) + 1 },
    })),

  closeTab: (tabId, onDispose, onEmpty) => {
    const res = applyCloseTab(get(), tabId, onDispose);
    if (!res) return;
    set((s) => {
      if (!s.pendingRemoteNavByTab[tabId]) return res.next;
      const nextNav = { ...s.pendingRemoteNavByTab };
      delete nextNav[tabId];
      return { ...res.next, pendingRemoteNavByTab: nextNav };
    });
    if (res.emptied) onEmpty?.();
  },

  clearAllTabs: (onDispose) => {
    const { tabs, openedSftpTabs } = get();
    if (onDispose) {
      for (const tab of tabs) onDispose(tab, Boolean(openedSftpTabs[tab.tabId]));
    }
    set({
      tabs: [],
      activeTabId: null,
      renamingTabId: null,
      openedSftpTabs: {},
      sftpModalByTab: {},
      editorCloseSeqByTab: {},
      pendingRemoteNavByTab: {},
    });
  },

  closeOtherTabs: (keepTabId, onDispose) => {
    const next = applyCloseOtherTabs(get(), keepTabId, onDispose);
    if (next) {
      set((s) => {
        const keptIds = new Set(next.tabs.map((t) => t.tabId));
        const nextNav: Record<string, { path: string; seq: number }> = {};
        for (const [id, entry] of Object.entries(s.pendingRemoteNavByTab)) {
          if (keptIds.has(id)) nextNav[id] = entry;
        }
        return { ...next, pendingRemoteNavByTab: nextNav };
      });
    }
  },

  reorderTab: (tabId, toIndex) =>
    set((s) => {
      const fromIndex = s.tabs.findIndex((t) => t.tabId === tabId);
      if (fromIndex < 0 || fromIndex === toIndex || toIndex < 0 || toIndex >= s.tabs.length) {
        return s;
      }
      const next = [...s.tabs];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return { tabs: next };
    }),

  bumpReconnectToken: (tabId, source = "tab") =>
    set((s) => ({
      tabs: s.tabs.map((tab) =>
        tab.tabId === tabId
          ? {
              ...tab,
              state: "CONNECTING",
              errorMessage: null,
              reconnectToken: tab.reconnectToken + 1,
              reconnectSource: source,
              ...(tab.tabKind === "sftp" ||
              (tab.tabKind === "editor" && tab.editorFile?.kind === "remote")
                ? { sftpState: "CONNECTING" as const }
                : {}),
            }
          : tab
      ),
    })),

  toggleSftpSplit: (tabId) =>
    set((s) => applyToggleSftpSplit(s.tabs, s.openedSftpTabs, tabId) ?? s),

  openSftpSplitAtDir: (tabId, remoteDir) =>
    set((s) =>
      applyOpenSftpSplitAtDir(
        s.tabs,
        s.openedSftpTabs,
        s.pendingRemoteNavByTab,
        tabId,
        remoteDir
      ) ?? s
    ),

  consumePendingRemoteNav: (tabId, seq) =>
    set((s) => {
      const cur = s.pendingRemoteNavByTab[tabId];
      if (!cur || cur.seq !== seq) return s;
      const next = { ...s.pendingRemoteNavByTab };
      delete next[tabId];
      return { pendingRemoteNavByTab: next };
    }),

  resizeSftpSplit: (tabId, ratio) =>
    set((s) => ({
      tabs: s.tabs.map((tab) =>
        tab.tabId === tabId ? { ...tab, sftpSplitRatio: ratio } : tab
      ),
    })),

  setSftpModalOpen: (tabId, open) =>
    set((s) => {
      if (Boolean(s.sftpModalByTab[tabId]) === open) return s;
      const next = { ...s.sftpModalByTab };
      if (open) next[tabId] = true;
      else delete next[tabId];
      return { sftpModalByTab: next };
    }),

  setSftpState: (tabId, sftpState) =>
    set((s) => ({
      tabs: s.tabs.map((tab) =>
        tab.tabId === tabId
          ? {
              ...tab,
              sftpState,
              ...(sftpState === "CONNECTED" ? { reconnectSource: undefined } : {}),
              ...(tab.tabKind === "sftp" || tab.tabKind === "editor"
                ? { state: sftpToTabState(sftpState) }
                : {}),
            }
          : tab
      ),
    })),

  updateSessionStatus: (tabId, state, errorMessage, activeForwards) =>
    set((s) => ({
      tabs: s.tabs.map((tab) =>
        tab.tabId === tabId
          ? {
              ...tab,
              state,
              errorMessage,
              activeForwards,
              ...(state === "ONLINE" ? { reconnectSource: undefined } : {}),
            }
          : tab
      ),
    })),

  updateSessionAck: (tabId, isAdmin, shellProfile) =>
    set((s) => ({ tabs: applyUpdateSessionAck(s.tabs, tabId, isAdmin, shellProfile) })),

  setTabShell: (tabId, shellProfile, reconnect = false) =>
    set((s) => ({ tabs: applySetTabShell(s.tabs, tabId, shellProfile, reconnect) })),

  removeTabIfMultiple: (tabId) =>
    set((s) => {
      if (s.tabs.length <= 1) return s;
      const idx = s.tabs.findIndex((t) => t.tabId === tabId);
      const nextTabs = s.tabs.filter((t) => t.tabId !== tabId);
      const nextActive =
        s.activeTabId === tabId && nextTabs.length > 0
          ? nextTabs[Math.min(Math.max(idx, 0), nextTabs.length - 1)].tabId
          : s.activeTabId;
      return {
        tabs: nextTabs,
        activeTabId: nextActive,
        renamingTabId: s.renamingTabId === tabId ? null : s.renamingTabId,
      };
    }),

  toggleAutoReconnect: (tabId, enabled) =>
    set((s) => ({
      tabs: s.tabs.map((tab) =>
        tab.tabId === tabId
          ? { ...tab, autoReconnect: tab.canAutoReconnect !== false ? enabled : false }
          : tab
      ),
    })),

  syncHostConfig: (saved) => set((s) => ({ tabs: applySyncHostConfig(s.tabs, saved) })),

  markLocalTabsAdmin: (elevated = true) =>
    set((s) => ({
      isAppElevated: elevated,
      tabs: elevated
        ? s.tabs.map((tab) => (isLocalTerminalTab(tab) ? { ...tab, isAdmin: true } : tab))
        : s.tabs,
    })),

  setLaunchDir: (dir) =>
    set((s) => ({
      tabs: s.tabs.map((tab, idx) =>
        idx === 0 && isLocalTerminalTab(tab) ? { ...tab, initialCwd: dir } : tab
      ),
    })),

  openDirectoryInTab: (dir) => {
    const now = Date.now();
    if (dir === lastOpenDir && now - lastOpenDirTime < 800) return;
    lastOpenDir = dir;
    lastOpenDirTime = now;

    const settings = useSettingsStore.getState().settings;
    set((s) =>
      applyOpenDirectoryInTab(s.tabs, s.activeTabId, dir, {
        defaultShellProfile: settings.defaultShellProfile,
        isAppElevated: s.isAppElevated,
        position: settings.newTabPosition,
      })
    );
  },

  openLocalFileInTab: (filePath, hostLabel) => {
    const patch = applyOpenLocalFileInTab(
      get(),
      filePath,
      hostLabel,
      useSettingsStore.getState().settings.newTabPosition
    );
    set(patch);
    return patch.activeTabId;
  },

  openLaunchFiles: (files, hostLabel, opts) => {
    const res = applyOpenLaunchFiles(get().tabs, files, hostLabel, opts?.replaceInitialLocal);
    if (res.validFiles.length === 0) return;
    if (res.editorTabs && res.replacedTabId) {
      set({
        tabs: res.editorTabs,
        activeTabId: res.editorTabs[res.editorTabs.length - 1].tabId,
        renamingTabId: null,
      });
      opts?.onDisposeTab?.(res.replacedTabId);
      return;
    }
    for (const filePath of res.validFiles) {
      get().openLocalFileInTab(filePath, hostLabel);
    }
  },

  restoreSessionTabs: (snapshot, opts) => {
    const hydrated = hydrateSnapshotTabs(snapshot, {
      validHostIds: opts?.validHostIds,
      isAppElevated: opts?.isAppElevated,
    });
    if (!hydrated) return false;

    const prevIds = get().tabs.map((t) => t.tabId);
    set({
      tabs: hydrated.tabs,
      activeTabId: hydrated.activeTabId,
      openedSftpTabs: hydrated.openedSftpTabs,
      sftpModalByTab: {},
      editorCloseSeqByTab: {},
      pendingRemoteNavByTab: {},
      renamingTabId: null,
    });
    for (const oldId of prevIds) {
      opts?.onDisposeTab?.(oldId);
    }
    return true;
  },
}));
