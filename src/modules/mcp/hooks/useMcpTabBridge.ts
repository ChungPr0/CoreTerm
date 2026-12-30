import { useEffect } from "react";
import { LOCAL_HOST_ID } from "@/shared/defaults";
import {
  hasTerminalSelection,
  readTerminalRenderedOutput,
} from "@/modules/terminal/utils/terminalBufferRegistry";
import { useTabsStore } from "@/modules/workspace";
import { mcpApi, type McpTabQueryEventDto } from "../api/mcpApi";

function handleTabQuery(query: McpTabQueryEventDto): unknown {
  const { tabs, activeTabId } = useTabsStore.getState();

  if (query.action === "list_tabs") {
    return {
      active_tab_id: activeTabId,
      tabs: tabs.map((tab) => ({
        tab_id: tab.tabId,
        title: tab.title,
        kind: tab.tabKind ?? (tab.hostId === LOCAL_HOST_ID ? "local_terminal" : "ssh_terminal"),
        host_id: tab.hostId === LOCAL_HOST_ID ? null : tab.hostId,
        host_subtitle: tab.hostSubtitle,
        state: tab.state,
        is_active: tab.tabId === activeTabId,
        has_selection: hasTerminalSelection(tab.tabId),
      })),
    };
  }

  const targetId = query.tab_id?.trim() || activeTabId;
  if (!targetId) {
    return { error: "No open tab found in CoreTerm." };
  }
  const tab = tabs.find((t) => t.tabId === targetId);
  if (!tab) {
    return { error: `Tab '${targetId}' not found.` };
  }

  if (query.action === "focus_tab") {
    useTabsStore.getState().setActiveTabId(tab.tabId);
    return { focused: true, tab_id: tab.tabId };
  }

  const output = readTerminalRenderedOutput(tab.tabId, {
    tailLines: query.tail_lines,
    grep: query.grep,
  });
  if (!output) {
    return {
      error: `Tab '${tab.title}' (${tab.tabKind ?? "non-terminal"}) does not have an active terminal buffer.`,
    };
  }

  return {
    tab_id: tab.tabId,
    title: tab.title,
    host_id: tab.hostId === LOCAL_HOST_ID ? null : tab.hostId,
    host_subtitle: tab.hostSubtitle,
    state: tab.state,
    selected_text: output.selected_text,
    lines: output.lines,
    total_lines: output.total_lines,
  };
}

export function useMcpTabBridge(): void {
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;

    mcpApi
      .onTabQuery((query) => {
        const payload = handleTabQuery(query);
        mcpApi.resolveTabQuery(query.request_id, payload).catch(() => {});
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}
