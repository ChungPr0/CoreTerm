import { beforeEach, describe, expect, it } from "vitest";
import { useTabsStore } from "@/modules/workspace";
import { openOrFocusLocalExplorer } from "../useTerminalLinkController";

describe("openOrFocusLocalExplorer", () => {
  beforeEach(() => {
    useTabsStore.setState({
      tabs: [
        {
          tabId: "term-1",
          hostId: "local",
          tabKind: "terminal",
          title: "PowerShell",
          hostSubtitle: "Local",
          state: "ONLINE",
          errorMessage: null,
          reconnectToken: 0,
        },
      ],
      activeTabId: "term-1",
      renamingTabId: null,
      openedSftpTabs: {},
      sftpModalByTab: {},
      editorCloseSeqByTab: {},
      pendingRemoteNavByTab: {},
    });
  });

  it("reuses an existing Explorer tab for the same normalized directory and opens a new tab for a different directory", () => {
    const firstId = openOrFocusLocalExplorer("D:\\Workspace\\core_term");
    expect(useTabsStore.getState().tabs).toHaveLength(2);
    expect(useTabsStore.getState().activeTabId).toBe(firstId);

    // Switch back to terminal tab, then click equivalent path with different casing/slashes
    useTabsStore.getState().setActiveTabId("term-1");
    const reusedId = openOrFocusLocalExplorer("d:/workspace/core_term/");
    expect(reusedId).toBe(firstId);
    expect(useTabsStore.getState().tabs).toHaveLength(2);
    expect(useTabsStore.getState().activeTabId).toBe(firstId);

    // Different directory opens a new Explorer tab
    const secondId = openOrFocusLocalExplorer("D:\\Workspace\\other_repo");
    expect(secondId).not.toBe(firstId);
    expect(useTabsStore.getState().tabs).toHaveLength(3);
    expect(useTabsStore.getState().activeTabId).toBe(secondId);
  });
});
