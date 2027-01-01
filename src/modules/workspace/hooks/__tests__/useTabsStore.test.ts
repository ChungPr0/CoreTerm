import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalTabItem } from "@/shared/types/ipc";
import { createLocalTab } from "../../utils/tabHelpers";
import { planWindowClose } from "../../utils/tabsStoreHelpers";
import { useTabsStore } from "../useTabsStore";

function makeTab(overrides: Partial<TerminalTabItem> = {}): TerminalTabItem {
  return {
    tabId: overrides.tabId ?? "t1",
    hostId: overrides.hostId ?? "h1",
    tabKind: overrides.tabKind ?? "terminal",
    title: overrides.title ?? "prod-1",
    hostSubtitle: overrides.hostSubtitle ?? "root@10.0.0.1",
    state: overrides.state ?? "ONLINE",
    errorMessage: null,
    reconnectToken: 0,
    autoReconnect: false,
    reconnectIntervalSec: 2,
    ...overrides,
  };
}

describe("useTabsStore", () => {
  beforeEach(() => {
    useTabsStore.setState({
      tabs: [makeTab({ tabId: "t1" }), makeTab({ tabId: "t2" })],
      activeTabId: "t1",
      isAppElevated: false,
      openedSftpTabs: {},
      sftpModalByTab: {},
    });
  });

  it("adds tabs and focuses the new tab", () => {
    useTabsStore.getState().addTab(makeTab({ tabId: "t3" }));
    expect(useTabsStore.getState().tabs.map((t) => t.tabId)).toEqual(["t1", "t2", "t3"]);
    expect(useTabsStore.getState().activeTabId).toBe("t3");
  });

  it("closes tabs, updates active tab, invokes dispose & onEmpty", () => {
    useTabsStore.getState().toggleSftpSplit("t1");
    useTabsStore.getState().setSftpModalOpen("t1", true);

    const disposed: Array<[string, boolean]> = [];
    const onEmpty = vi.fn();

    useTabsStore.getState().closeTab("t1", (tab, hadSftp) => disposed.push([tab.tabId, hadSftp]), onEmpty);
    expect(disposed).toEqual([["t1", true]]);
    expect(useTabsStore.getState().activeTabId).toBe("t2");
    expect(useTabsStore.getState().openedSftpTabs["t1"]).toBeUndefined();
    expect(useTabsStore.getState().sftpModalByTab["t1"]).toBeUndefined();
    expect(onEmpty).not.toHaveBeenCalled();

    useTabsStore.getState().closeTab("t2", undefined, onEmpty);
    expect(onEmpty).toHaveBeenCalledTimes(1);
    expect(useTabsStore.getState().tabs).toHaveLength(0);
    expect(useTabsStore.getState().activeTabId).toBeNull();
  });

  it("closes other tabs cleanly while keeping split state of survivor", () => {
    useTabsStore.getState().addTab(makeTab({ tabId: "t3" }));
    useTabsStore.getState().toggleSftpSplit("t2");
    const closed: string[] = [];

    useTabsStore.getState().closeOtherTabs("t2", (tab) => closed.push(tab.tabId));
    expect(closed).toEqual(["t1", "t3"]);
    expect(useTabsStore.getState().tabs.map((t) => t.tabId)).toEqual(["t2"]);
    expect(useTabsStore.getState().activeTabId).toBe("t2");
    expect(useTabsStore.getState().openedSftpTabs).toEqual({ t2: true });
  });

  it("reorders tabs safely within bounds", () => {
    useTabsStore.getState().addTab(makeTab({ tabId: "t3" }));
    useTabsStore.getState().reorderTab("t1", 2);
    expect(useTabsStore.getState().tabs.map((t) => t.tabId)).toEqual(["t2", "t3", "t1"]);

    useTabsStore.getState().reorderTab("t2", 99);
    expect(useTabsStore.getState().tabs.map((t) => t.tabId)).toEqual(["t2", "t3", "t1"]);
  });

  it("toggles file/sftp split on terminal tabs while keeping openedSftpTabs remote-only", () => {
    useTabsStore.setState({
      tabs: [
        makeTab({ tabId: "local-1", hostId: "local" }),
        makeTab({ tabId: "ssh-1", hostId: "h1" }),
        makeTab({ tabId: "sftp-1", hostId: "h1", tabKind: "sftp" }),
        makeTab({ tabId: "exp-1", hostId: "local", tabKind: "explorer" }),
      ],
      activeTabId: "ssh-1",
      openedSftpTabs: {},
      sftpModalByTab: {},
    });

    useTabsStore.getState().toggleSftpSplit("local-1");
    useTabsStore.getState().toggleSftpSplit("sftp-1");
    useTabsStore.getState().toggleSftpSplit("exp-1");
    expect(useTabsStore.getState().openedSftpTabs).toEqual({});
    expect(useTabsStore.getState().tabs.find((t) => t.tabId === "local-1")?.sftpOpen).toBe(true);
    expect(useTabsStore.getState().tabs.find((t) => t.tabId === "exp-1")?.sftpOpen).toBeUndefined();

    useTabsStore.getState().toggleSftpSplit("ssh-1");
    const ssh = useTabsStore.getState().tabs.find((t) => t.tabId === "ssh-1");
    expect(ssh?.sftpOpen).toBe(true);
    expect(ssh?.sftpSplitRatio).toBe(0.45);
    expect(useTabsStore.getState().openedSftpTabs["ssh-1"]).toBe(true);

    useTabsStore.getState().resizeSftpSplit("ssh-1", 0.6);
    expect(useTabsStore.getState().tabs.find((t) => t.tabId === "ssh-1")?.sftpSplitRatio).toBe(0.6);
  });

  it("opens standalone explorer tabs and updates explorer cwd/title cleanly", () => {
    const expId = useTabsStore.getState().openExplorerTab("D:\\Workspace\\core_term");
    let expTab = useTabsStore.getState().tabs.find((t) => t.tabId === expId);
    expect(expTab?.tabKind).toBe("explorer");
    expect(expTab?.hostId).toBe("local");
    expect(expTab?.title).toBe("core_term");
    expect(expTab?.initialCwd).toBe("D:\\Workspace\\core_term");

    useTabsStore.getState().setExplorerCwd(expId, "C:\\Users\\Public");
    expTab = useTabsStore.getState().tabs.find((t) => t.tabId === expId);
    expect(expTab?.title).toBe("Public");
    expect(expTab?.hostSubtitle).toBe("C:\\Users\\Public");
    expect(expTab?.initialCwd).toBe("C:\\Users\\Public");
  });

  it("maps pure sftp connection state into tab status", () => {
    useTabsStore.setState({
      tabs: [makeTab({ tabId: "sftp-1", tabKind: "sftp", state: "CONNECTING" })],
      activeTabId: "sftp-1",
      openedSftpTabs: {},
      sftpModalByTab: {},
    });

    useTabsStore.getState().setSftpState("sftp-1", "CONNECTED");
    const tab = useTabsStore.getState().tabs[0];
    expect(tab.sftpState).toBe("CONNECTED");
    expect(tab.state).toBe("ONLINE");

    // setSftpTabCwd tracks live remote folder on standalone SFTP tabs without changing title
    useTabsStore.getState().setSftpTabCwd("sftp-1", "/var/www/app");
    expect(useTabsStore.getState().tabs[0].initialCwd).toBe("/var/www/app");
    expect(useTabsStore.getState().tabs[0].title).toBe("prod-1");
  });

  it("creates local tabs preserving ShellProfile metadata", () => {
    const gitBash = {
      id: "git-bash",
      kind: "git-bash",
      name: "Git Bash",
      executable: "C:\\Program Files\\Git\\bin\\bash.exe",
      args: ["--login", "-i"],
    };
    const tab = createLocalTab(gitBash, true);
    expect(tab.hostId).toBe("local");
    expect(tab.title).toBe("Git Bash");
    expect(tab.shellProfile).toEqual(gitBash);
    expect(tab.isAdmin).toBe(true);
  });

  it("allows renaming only local shell tabs with non-empty trimmed titles", () => {
    useTabsStore.setState({
      tabs: [
        makeTab({ tabId: "local-1", hostId: "local", title: "PowerShell" }),
        makeTab({ tabId: "ssh-1", hostId: "h1", title: "prod-ssh" }),
        makeTab({ tabId: "sftp-1", hostId: "h1", tabKind: "sftp", title: "SFTP" }),
      ],
      activeTabId: "local-1",
      renamingTabId: null,
      openedSftpTabs: {},
      sftpModalByTab: {},
    });

    useTabsStore.getState().startRenamingTab("ssh-1");
    expect(useTabsStore.getState().renamingTabId).toBeNull();

    useTabsStore.getState().startRenamingTab("local-1");
    expect(useTabsStore.getState().renamingTabId).toBe("local-1");

    useTabsStore.getState().renameTab("local-1", "   ");
    expect(useTabsStore.getState().tabs[0].title).toBe("PowerShell");
    expect(useTabsStore.getState().renamingTabId).toBeNull();

    useTabsStore.getState().renameTab("local-1", "  Build Shell  ");
    expect(useTabsStore.getState().tabs[0].title).toBe("Build Shell");

    useTabsStore.getState().renameTab("ssh-1", "Hacked");
    useTabsStore.getState().renameTab("sftp-1", "Hacked");
    expect(useTabsStore.getState().tabs[1].title).toBe("prod-ssh");
    expect(useTabsStore.getState().tabs[2].title).toBe("SFTP");
  });

  it("syncs resolved fallback shell from session ack and allows switching shell profile", () => {
    const autoTab = createLocalTab(null);
    expect(autoTab.title).toBe("Terminal");
    expect(autoTab.shellProfile).toBeUndefined();

    const cmdShell = {
      id: "cmd",
      kind: "cmd",
      name: "CMD",
      executable: "C:\\Windows\\System32\\cmd.exe",
      args: [],
    };
    const customShell = {
      id: "custom:1",
      kind: "custom",
      name: "Nushell",
      executable: "D:\\Tools\\nu.exe",
      args: [],
    };

    useTabsStore.setState({
      tabs: [autoTab],
      activeTabId: autoTab.tabId,
      renamingTabId: null,
      openedSftpTabs: {},
      sftpModalByTab: {},
    });

    useTabsStore.getState().updateSessionAck(autoTab.tabId, true, cmdShell);
    let current = useTabsStore.getState().tabs[0];
    expect(current.isAdmin).toBe(true);
    expect(current.title).toBe("CMD");
    expect(current.shellProfile).toEqual(cmdShell);

    useTabsStore.getState().setTabShell(autoTab.tabId, customShell, true);
    current = useTabsStore.getState().tabs[0];
    expect(current.shellProfile).toEqual(customShell);
    expect(current.title).toBe("Nushell");
    expect(current.reconnectToken).toBe(1);
    expect(current.state).toBe("CONNECTING");
  });

  it("enforces canAutoReconnect policy on toggleAutoReconnect and syncHostConfig", () => {
    useTabsStore.setState({
      tabs: [
        makeTab({ tabId: "t1", hostId: "h1", canAutoReconnect: false, autoReconnect: false }),
        makeTab({ tabId: "t2", hostId: "h2", canAutoReconnect: true, autoReconnect: false }),
      ],
      activeTabId: "t1",
      openedSftpTabs: {},
      sftpModalByTab: {},
    });

    useTabsStore.getState().toggleAutoReconnect("t1", true);
    expect(useTabsStore.getState().tabs[0].autoReconnect).toBe(false);

    useTabsStore.getState().toggleAutoReconnect("t2", true);
    expect(useTabsStore.getState().tabs[1].autoReconnect).toBe(true);

    // syncHostConfig with password prompt (should disable auto_reconnect)
    useTabsStore.getState().syncHostConfig({
      id: "h2",
      auth_method: "PASSWORD",
      password_mode: "PROMPT_EVERY_TIME",
      options: { auto_reconnect: true, reconnect_interval_sec: 5 } as any,
    } as any);

    const h2Tab = useTabsStore.getState().tabs.find((t) => t.tabId === "t2");
    expect(h2Tab?.canAutoReconnect).toBe(false);
    expect(h2Tab?.autoReconnect).toBe(false);
  });

  it("handles setLaunchDir and openDirectoryInTab properly", () => {
    useTabsStore.setState({
      tabs: [
        makeTab({
          tabId: "t1",
          hostId: "local",
          title: "PowerShell",
          shellProfile: {
            id: "pwsh",
            name: "PowerShell",
            kind: "powershell",
            executable: "powershell.exe",
            args: [],
          },
        }),
      ],
      activeTabId: "t1",
      openedSftpTabs: {},
      sftpModalByTab: {},
    });

    useTabsStore.getState().setLaunchDir("C:\\Projects\\my-app");
    expect(useTabsStore.getState().tabs[0].initialCwd).toBe("C:\\Projects\\my-app");
    expect(useTabsStore.getState().tabs[0].title).toBe("PowerShell");

    useTabsStore.getState().openDirectoryInTab("D:\\Workspace\\new-proj");
    const tabs = useTabsStore.getState().tabs;
    expect(tabs).toHaveLength(2);
    expect(tabs[1].initialCwd).toBe("D:\\Workspace\\new-proj");
    expect(tabs[1].title).toBe("PowerShell");
    expect(tabs[1].hostSubtitle).toBe("Local");
    expect(useTabsStore.getState().activeTabId).toBe(tabs[1].tabId);

    // Debounce duplicate call with same directory does not create extra tab
    useTabsStore.getState().openDirectoryInTab("D:\\Workspace\\new-proj");
    expect(useTabsStore.getState().tabs).toHaveLength(2);
  });

  it("uses process-level isAppElevated rather than per-tab isAdmin when opening directory tabs", () => {
    useTabsStore.setState({
      tabs: [
        makeTab({
          tabId: "elevated-tab",
          hostId: "local",
          title: "Admin PowerShell",
          isAdmin: true,
        }),
      ],
      activeTabId: "elevated-tab",
      isAppElevated: false,
      openedSftpTabs: {},
      sftpModalByTab: {},
    });

    useTabsStore.getState().openDirectoryInTab("D:\\Workspace\\unelevated-dir");
    const unelevatedCreated = useTabsStore.getState().tabs[1];
    expect(unelevatedCreated.initialCwd).toBe("D:\\Workspace\\unelevated-dir");
    expect(unelevatedCreated.isAdmin).toBe(false);

    useTabsStore.getState().markLocalTabsAdmin(true);
    expect(useTabsStore.getState().isAppElevated).toBe(true);
    expect(useTabsStore.getState().tabs[1].isAdmin).toBe(true);

    useTabsStore.getState().openDirectoryInTab("D:\\Workspace\\elevated-dir");
    const elevatedCreated = useTabsStore.getState().tabs[2];
    expect(elevatedCreated.initialCwd).toBe("D:\\Workspace\\elevated-dir");
    expect(elevatedCreated.isAdmin).toBe(true);
  });

  it("handles edge cases when closing or operating on non-existent tab IDs", () => {
    useTabsStore.setState({
      tabs: [makeTab({ tabId: "t1" }), makeTab({ tabId: "t2" })],
      activeTabId: "t1",
      openedSftpTabs: {},
      sftpModalByTab: {},
    });

    // Closing a non-existent tab should be a safe no-op
    useTabsStore.getState().closeTab("non-existent-id");
    expect(useTabsStore.getState().tabs).toHaveLength(2);
    expect(useTabsStore.getState().activeTabId).toBe("t1");

    // closeOtherTabs with a non-existent target should not delete all tabs
    useTabsStore.getState().closeOtherTabs("non-existent-id");
    expect(useTabsStore.getState().tabs).toHaveLength(2);

    // Reordering a non-existent tab or invalid indices should be safe
    useTabsStore.getState().reorderTab("non-existent-id", 0);
    expect(useTabsStore.getState().tabs.map((t) => t.tabId)).toEqual(["t1", "t2"]);

    useTabsStore.getState().reorderTab("t1", -1);
    expect(useTabsStore.getState().tabs.map((t) => t.tabId)).toEqual(["t1", "t2"]);

    // Resizing SFTP split on non-existent tab is safe
    useTabsStore.getState().resizeSftpSplit("non-existent-id", 0.7);
    expect(useTabsStore.getState().tabs.map((t) => t.tabId)).toEqual(["t1", "t2"]);
  });

  it("activates adjacent tab smoothly when closing middle tab", () => {
    useTabsStore.setState({
      tabs: [makeTab({ tabId: "t1" }), makeTab({ tabId: "t2" }), makeTab({ tabId: "t3" })],
      activeTabId: "t2",
      openedSftpTabs: {},
      sftpModalByTab: {},
    });

    useTabsStore.getState().closeTab("t2");
    expect(useTabsStore.getState().tabs.map((t) => t.tabId)).toEqual(["t1", "t3"]);
    // Should focus either the next tab (t3) or previous (t1)
    expect(["t1", "t3"]).toContain(useTabsStore.getState().activeTabId);
  });

  it("manages SFTP modal open and close states per tab", () => {
    useTabsStore.setState({
      tabs: [makeTab({ tabId: "t1" }), makeTab({ tabId: "t2" })],
      activeTabId: "t1",
      openedSftpTabs: {},
      sftpModalByTab: {},
    });

    useTabsStore.getState().setSftpModalOpen("t1", true);
    expect(useTabsStore.getState().sftpModalByTab["t1"]).toBe(true);
    expect(useTabsStore.getState().sftpModalByTab["t2"]).toBeUndefined();

    useTabsStore.getState().setSftpModalOpen("t1", false);
    expect(useTabsStore.getState().sftpModalByTab["t1"]).toBeUndefined();
  });

  it("opens independent parallel editor tabs, deduplicates same file, tracks dirty & SFTP state", () => {
    const id1 = useTabsStore.getState().openEditorTab(
      {
        kind: "remote",
        path: "/etc/nginx/nginx.conf",
        name: "nginx.conf",
        hostLabel: "prod-1",
      },
      "h1"
    );
    const id2 = useTabsStore.getState().openEditorTab(
      {
        kind: "remote",
        path: "/etc/hosts",
        name: "hosts",
        hostLabel: "prod-1",
      },
      "h1"
    );
    expect(id1).not.toBe(id2);
    expect(useTabsStore.getState().activeTabId).toBe(id2);
    expect(useTabsStore.getState().openedSftpTabs[id1]).toBe(true);

    const dupId = useTabsStore.getState().openEditorTab(
      {
        kind: "remote",
        path: "/etc/nginx/nginx.conf",
        name: "nginx.conf",
        hostLabel: "prod-1",
      },
      "h1"
    );
    expect(dupId).toBe(id1);
    expect(useTabsStore.getState().activeTabId).toBe(id1);

    useTabsStore.getState().setEditorDirty(id1, true);
    expect(useTabsStore.getState().tabs.find((t) => t.tabId === id1)?.editorFile?.dirty).toBe(true);

    useTabsStore.getState().startRenamingTab(id1);
    expect(useTabsStore.getState().renamingTabId).toBeNull();
    useTabsStore.getState().toggleSftpSplit(id1);
    expect(useTabsStore.getState().tabs.find((t) => t.tabId === id1)?.sftpOpen).toBeUndefined();

    useTabsStore.getState().setSftpState(id1, "CONNECTED");
    expect(useTabsStore.getState().tabs.find((t) => t.tabId === id1)?.state).toBe("ONLINE");

    useTabsStore.getState().closeTab("t1");
    expect(useTabsStore.getState().tabs.find((t) => t.tabId === id1)?.state).toBe("ONLINE");

    useTabsStore.getState().setSftpState(id1, "DISCONNECTED");
    expect(useTabsStore.getState().tabs.find((t) => t.tabId === id1)?.state).toBe("DISCONNECTED");
  });

  it("propagates and syncs autoReconnect config for remote editor tabs while disabling for local", () => {
    useTabsStore.setState({
      tabs: [
        makeTab({
          tabId: "sftp-1",
          hostId: "h1",
          tabKind: "sftp",
          canAutoReconnect: true,
          autoReconnect: true,
          reconnectIntervalSec: 5,
        }),
      ],
      activeTabId: "sftp-1",
      openedSftpTabs: {},
      sftpModalByTab: {},
    });

    // Inherits from existing host tab when config is omitted
    const inheritedId = useTabsStore.getState().openEditorTab(
      {
        kind: "remote",
        path: "/etc/nginx/nginx.conf",
        name: "nginx.conf",
        hostLabel: "prod-1",
      },
      "h1"
    );
    const inheritedTab = useTabsStore.getState().tabs.find((t) => t.tabId === inheritedId);
    expect(inheritedTab?.canAutoReconnect).toBe(true);
    expect(inheritedTab?.autoReconnect).toBe(true);
    expect(inheritedTab?.reconnectIntervalSec).toBe(5);

    // Explicit config overrides and respects canAutoReconnect === false
    const restrictedId = useTabsStore.getState().openEditorTab(
      {
        kind: "remote",
        path: "/etc/hosts",
        name: "hosts",
        hostLabel: "prod-2",
      },
      "h2",
      { canAutoReconnect: false, autoReconnect: true, reconnectIntervalSec: 10 }
    );
    const restrictedTab = useTabsStore.getState().tabs.find((t) => t.tabId === restrictedId);
    expect(restrictedTab?.canAutoReconnect).toBe(false);
    expect(restrictedTab?.autoReconnect).toBe(false);
    expect(restrictedTab?.reconnectIntervalSec).toBe(10);

    // Local editor tabs always keep autoReconnect disabled
    const localId = useTabsStore.getState().openEditorTab(
      {
        kind: "local",
        path: "C:\\temp\\notes.txt",
        name: "notes.txt",
        hostLabel: "Local",
      },
      "h1",
      { canAutoReconnect: true, autoReconnect: true, reconnectIntervalSec: 5 }
    );
    const localTab = useTabsStore.getState().tabs.find((t) => t.tabId === localId);
    expect(localTab?.canAutoReconnect).toBe(false);
    expect(localTab?.autoReconnect).toBe(false);

    // syncHostConfig propagates updated auto_reconnect settings to remote editor tabs
    useTabsStore.getState().syncHostConfig({
      id: "h1",
      auth_method: "SSH_KEY",
      password_mode: "NONE",
      options: { auto_reconnect: false, reconnect_interval_sec: 8 } as any,
    } as any);
    const syncedEditor = useTabsStore.getState().tabs.find((t) => t.tabId === inheritedId);
    expect(syncedEditor?.canAutoReconnect).toBe(true);
    expect(syncedEditor?.autoReconnect).toBe(false);
    expect(syncedEditor?.reconnectIntervalSec).toBe(8);
  });

  it("normalizes Windows local editor paths and guards dirty editor tabs on closeOtherTabs", () => {
    const localId = useTabsStore.getState().openEditorTab(
      {
        kind: "local",
        path: "C:\\Users\\Dev\\Config.json",
        name: "Config.json",
        hostLabel: "Local",
      },
      "local"
    );
    const sameLocalId = useTabsStore.getState().openEditorTab(
      {
        kind: "local",
        path: "c:/users/dev/config.json",
        name: "config.json",
        hostLabel: "Local",
      },
      "local"
    );
    expect(sameLocalId).toBe(localId);

    // Mark the local editor dirty and run closeOtherTabs keeping t1
    useTabsStore.getState().setEditorDirty(localId, true);
    const disposed: string[] = [];
    useTabsStore.getState().closeOtherTabs("t1", (tab) => disposed.push(tab.tabId));

    // t2 is closed, but dirty editor tab is preserved and prompted to close
    expect(disposed).toEqual(["t2"]);
    expect(useTabsStore.getState().tabs.map((t) => t.tabId)).toEqual(["t1", localId]);
    expect(useTabsStore.getState().activeTabId).toBe(localId);
    expect(useTabsStore.getState().editorCloseSeqByTab[localId]).toBe(1);
  });

  it("opens local files in editor via openLocalFileInTab and openLaunchFiles", () => {
    // 1. Cold start with single local terminal tab: replaceInitialLocal replaces it cleanly
    useTabsStore.setState({
      tabs: [makeTab({ tabId: "init-local", hostId: "local", title: "PowerShell" })],
      activeTabId: "init-local",
      renamingTabId: null,
      openedSftpTabs: {},
      sftpModalByTab: {},
      editorCloseSeqByTab: {},
      sftpRefreshSeqByHost: {},
    });

    const disposedIds: string[] = [];
    useTabsStore.getState().openLaunchFiles(
      ["D:\\Notes\\todo.md", "d:/notes/TODO.md", "D:\\Notes\\app.json"],
      "Local",
      {
        replaceInitialLocal: true,
        onDisposeTab: (id) => disposedIds.push(id),
      }
    );

    expect(disposedIds).toEqual(["init-local"]);
    const afterLaunch = useTabsStore.getState().tabs;
    expect(afterLaunch).toHaveLength(2);
    expect(afterLaunch[0].tabKind).toBe("editor");
    expect(afterLaunch[0].title).toBe("todo.md");
    expect(afterLaunch[0].editorFile?.kind).toBe("local");
    expect(afterLaunch[0].editorFile?.path).toBe("D:\\Notes\\todo.md");
    expect(afterLaunch[1].title).toBe("app.json");
    expect(useTabsStore.getState().activeTabId).toBe(afterLaunch[1].tabId);

    // 2. Single-instance openLocalFileInTab activates existing tab instead of duplicating
    const existingId = useTabsStore.getState().openLocalFileInTab("d:/notes/todo.md", "Local");
    expect(existingId).toBe(afterLaunch[0].tabId);
    expect(useTabsStore.getState().tabs).toHaveLength(2);
    expect(useTabsStore.getState().activeTabId).toBe(afterLaunch[0].tabId);

    // 3. Single-instance openLocalFileInTab opens new file alongside existing tabs
    const thirdId = useTabsStore.getState().openLocalFileInTab("C:\\Windows\\hosts", "Local");
    expect(useTabsStore.getState().tabs).toHaveLength(3);
    expect(useTabsStore.getState().activeTabId).toBe(thirdId);
    expect(useTabsStore.getState().tabs[2].title).toBe("hosts");
  });

  it("opens singleton settings tab, focuses on repeat calls, and blocks rename or sftp split", () => {
    const firstId = useTabsStore.getState().openSettingsTab("general");
    expect(useTabsStore.getState().activeTabId).toBe(firstId);
    const createdTab = useTabsStore.getState().tabs.find((t) => t.tabId === firstId);
    expect(createdTab?.tabKind).toBe("settings");
    expect(createdTab?.settingsSection).toBe("general");

    // Switch away to another tab, then re-open settings with a section target
    useTabsStore.getState().setActiveTabId("t1");
    expect(useTabsStore.getState().activeTabId).toBe("t1");

    const secondId = useTabsStore.getState().openSettingsTab("shells");
    expect(secondId).toBe(firstId);
    expect(useTabsStore.getState().tabs.filter((t) => t.tabKind === "settings")).toHaveLength(1);
    expect(useTabsStore.getState().activeTabId).toBe(firstId);
    expect(
      useTabsStore.getState().tabs.find((t) => t.tabId === firstId)?.settingsSection
    ).toBe("shells");

    useTabsStore.getState().setSettingsSection(firstId, "terminal");
    expect(
      useTabsStore.getState().tabs.find((t) => t.tabId === firstId)?.settingsSection
    ).toBe("terminal");

    useTabsStore.getState().startRenamingTab(firstId);
    expect(useTabsStore.getState().renamingTabId).toBeNull();
    useTabsStore.getState().toggleSftpSplit(firstId);
    expect(useTabsStore.getState().openedSftpTabs[firstId]).toBeUndefined();
  });

  it("opens singleton mcp tab, focuses on repeat calls, and blocks rename or sftp split", () => {
    const firstId = useTabsStore.getState().openMcpTab();
    expect(useTabsStore.getState().activeTabId).toBe(firstId);
    const createdTab = useTabsStore.getState().tabs.find((t) => t.tabId === firstId);
    expect(createdTab?.tabKind).toBe("mcp");

    useTabsStore.getState().setActiveTabId("t1");
    expect(useTabsStore.getState().activeTabId).toBe("t1");

    const secondId = useTabsStore.getState().openMcpTab();
    expect(secondId).toBe(firstId);
    expect(useTabsStore.getState().tabs.filter((t) => t.tabKind === "mcp")).toHaveLength(1);
    expect(useTabsStore.getState().activeTabId).toBe(firstId);

    useTabsStore.getState().startRenamingTab(firstId);
    expect(useTabsStore.getState().renamingTabId).toBeNull();
    useTabsStore.getState().toggleSftpSplit(firstId);
    expect(useTabsStore.getState().openedSftpTabs[firstId]).toBeUndefined();
  });

  it("inserts newly created tabs immediately after active tab when newTabPosition is 'after_current'", async () => {
    const { useSettingsStore } = await import("@/modules/settings");
    const prevPos = useSettingsStore.getState().settings.newTabPosition;
    try {
      useSettingsStore.setState((s) => ({
        settings: { ...s.settings, newTabPosition: "after_current" },
      }));

      useTabsStore.setState({
        tabs: [
          makeTab({ tabId: "a", title: "Tab A" }),
          makeTab({ tabId: "b", title: "Tab B" }),
          makeTab({ tabId: "c", title: "Tab C" }),
        ],
        activeTabId: "a",
        renamingTabId: null,
        openedSftpTabs: {},
        sftpModalByTab: {},
        editorCloseSeqByTab: {},
        sftpRefreshSeqByHost: {},
      });

      useTabsStore.getState().addTab(makeTab({ tabId: "inserted", title: "Inserted" }));
      expect(useTabsStore.getState().tabs.map((t) => t.tabId)).toEqual([
        "a",
        "inserted",
        "b",
        "c",
      ]);
      expect(useTabsStore.getState().activeTabId).toBe("inserted");
    } finally {
      useSettingsStore.setState((s) => ({
        settings: { ...s.settings, newTabPosition: prevPos },
      }));
    }
  });

  it("planWindowClose guards unsaved editor tabs before multi-tab or immediate exit", () => {
    const singleDirtyEditor = [
      makeTab({
        tabId: "ed-1",
        hostId: "local",
        tabKind: "editor",
        editorFile: {
          kind: "local",
          path: "D:\\notes.md",
          name: "notes.md",
          hostLabel: "Local",
          dirty: true,
        },
      }),
    ];
    expect(planWindowClose(singleDirtyEditor, false)).toEqual({
      action: "prompt_dirty_editor",
      tabId: "ed-1",
    });
    expect(planWindowClose(singleDirtyEditor, true)).toEqual({
      action: "prompt_dirty_editor",
      tabId: "ed-1",
    });

    const mixedTabs = [
      makeTab({ tabId: "ssh-1", hostId: "h1" }),
      makeTab({
        tabId: "ed-clean",
        hostId: "local",
        tabKind: "editor",
        editorFile: {
          kind: "local",
          path: "D:\\clean.md",
          name: "clean.md",
          hostLabel: "Local",
          dirty: false,
        },
      }),
      singleDirtyEditor[0],
    ];
    expect(planWindowClose(mixedTabs, true)).toEqual({
      action: "prompt_dirty_editor",
      tabId: "ed-1",
    });

    const cleanMultiTabs = mixedTabs.slice(0, 2);
    expect(planWindowClose(cleanMultiTabs, true)).toEqual({
      action: "prompt_multi_tabs",
      count: 2,
    });
    expect(planWindowClose(cleanMultiTabs, false)).toEqual({
      action: "close_now",
    });
    expect(planWindowClose([cleanMultiTabs[0]], true)).toEqual({
      action: "close_now",
    });
  });

  it("updates targetLine, targetCol, and increments jumpSeq when opening an existing editor tab", () => {
    const id = useTabsStore.getState().openEditorTab(
      {
        kind: "local",
        path: "D:\\Workspace\\src\\App.tsx",
        name: "App.tsx",
        hostLabel: "Local",
        targetLine: 15,
        targetCol: 4,
      },
      "local"
    );
    let tab = useTabsStore.getState().tabs.find((t) => t.tabId === id);
    expect(tab?.editorFile?.targetLine).toBe(15);
    expect(tab?.editorFile?.targetCol).toBe(4);
    expect(tab?.editorFile?.jumpSeq).toBe(1);

    useTabsStore.getState().setActiveTabId("t1");
    const sameId = useTabsStore.getState().openEditorTab(
      {
        kind: "local",
        path: "d:/workspace/src/app.tsx",
        name: "App.tsx",
        hostLabel: "Local",
        targetLine: 88,
        targetCol: 12,
      },
      "local"
    );
    expect(sameId).toBe(id);
    expect(useTabsStore.getState().activeTabId).toBe(id);
    tab = useTabsStore.getState().tabs.find((t) => t.tabId === id);
    expect(tab?.editorFile?.targetLine).toBe(88);
    expect(tab?.editorFile?.targetCol).toBe(12);
    expect(tab?.editorFile?.jumpSeq).toBe(2);
  });

  it("opens SFTP split at target remote directory and consumes pending navigation cleanly", () => {
    useTabsStore.setState({
      tabs: [
        makeTab({ tabId: "local-1", hostId: "local" }),
        makeTab({ tabId: "ssh-1", hostId: "h1", sftpOpen: false }),
      ],
      activeTabId: "ssh-1",
      openedSftpTabs: {},
      sftpModalByTab: {},
      pendingRemoteNavByTab: {},
    });

    // Ignored for local tabs
    useTabsStore.getState().openSftpSplitAtDir("local-1", "/tmp");
    expect(useTabsStore.getState().pendingRemoteNavByTab["local-1"]).toBeUndefined();

    useTabsStore.getState().openSftpSplitAtDir("ssh-1", "/etc/nginx");
    const ssh = useTabsStore.getState().tabs.find((t) => t.tabId === "ssh-1");
    expect(ssh?.sftpOpen).toBe(true);
    expect(useTabsStore.getState().openedSftpTabs["ssh-1"]).toBe(true);
    expect(useTabsStore.getState().pendingRemoteNavByTab["ssh-1"]).toEqual({
      path: "/etc/nginx",
      seq: 1,
    });

    useTabsStore.getState().consumePendingRemoteNav("ssh-1", 1);
    expect(useTabsStore.getState().pendingRemoteNavByTab["ssh-1"]).toBeUndefined();
  });
});
