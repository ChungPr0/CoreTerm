import { useEffect } from "react";
import { create } from "zustand";
import {
  mcpApi,
  type McpActivityEntryDto,
  type McpApprovalDecision,
  type McpApprovalRequestDto,
  type McpClientInfoDto,
  type McpStatusDto,
} from "../api/mcpApi";

interface McpStoreState {
  status: McpStatusDto | null;
  activity: McpActivityEntryDto[];
  pendingApprovals: McpApprovalRequestDto[];
  isDrawerOpen: boolean;
  refreshStatus: () => Promise<void>;
  refreshPendingApprovals: () => Promise<void>;
  setHttpConfig: (enabled: boolean, port: number) => Promise<McpStatusDto>;
  regenerateHttpToken: () => Promise<McpStatusDto>;
  clearDisconnectedClients: () => Promise<void>;
  refreshActivity: () => Promise<void>;
  setEnabled: (enabled: boolean) => Promise<McpStatusDto>;
  setBackgroundEnabled: (enabled: boolean) => Promise<McpStatusDto>;
  resolveApproval: (requestId: string, decision: McpApprovalDecision) => Promise<void>;
  clearSessionTrust: () => Promise<void>;
  clearActivity: () => Promise<void>;
  closeTunnel: (tunnelId: string) => Promise<void>;
  setDrawerOpen: (open: boolean) => void;
  toggleDrawer: () => void;
  pushApproval: (req: McpApprovalRequestDto) => void;
  removeApproval: (requestId: string) => void;
  pushActivity: (entry: McpActivityEntryDto) => void;
  setClients: (clients: McpClientInfoDto[]) => void;
}

export const useMcpStore = create<McpStoreState>((set, get) => ({
  status: null,
  activity: [],
  pendingApprovals: [],
  isDrawerOpen: false,

  refreshStatus: async () => {
    try {
      const status = await mcpApi.getStatus();
      set({ status });
    } catch {
      // Ignore outside Tauri runtime (e.g. unit tests)
    }
  },

  refreshPendingApprovals: async () => {
    try {
      const list = await mcpApi.listPendingApprovals();
      set((s) => {
        const merged = [...list];
        for (const existing of s.pendingApprovals) {
          if (!merged.some((item) => item.request_id === existing.request_id)) {
            merged.push(existing);
          }
        }
        merged.sort((a, b) => a.created_at_ms - b.created_at_ms);
        return { pendingApprovals: merged };
      });
    } catch {
      // Ignore outside Tauri runtime
    }
  },

  setHttpConfig: async (enabled: boolean, port: number) => {
    const status = await mcpApi.setHttpConfig(enabled, port);
    set({ status });
    return status;
  },

  regenerateHttpToken: async () => {
    const status = await mcpApi.regenerateHttpToken();
    set({ status });
    return status;
  },

  clearDisconnectedClients: async () => {
    const clients = await mcpApi.clearDisconnectedClients();
    set((s) => (s.status ? { status: { ...s.status, connected_clients: clients } } : s));
    await Promise.all([get().refreshStatus(), get().refreshActivity()]);
  },

  refreshActivity: async () => {
    try {
      const activity = await mcpApi.listActivity();
      set({ activity });
    } catch {
      // Ignore outside Tauri runtime
    }
  },

  setEnabled: async (enabled: boolean) => {
    const status = await mcpApi.setEnabled(enabled);
    set((s) => ({
      status,
      pendingApprovals: enabled ? s.pendingApprovals : [],
    }));
    return status;
  },

  setBackgroundEnabled: async (enabled: boolean) => {
    const status = await mcpApi.setBackgroundEnabled(enabled);
    set({ status });
    return status;
  },

  resolveApproval: async (requestId: string, decision: McpApprovalDecision) => {
    await mcpApi.resolveApproval(requestId, decision);
    set((s) => ({
      pendingApprovals: s.pendingApprovals.filter((r) => r.request_id !== requestId),
    }));
    void get().refreshStatus();
  },

  clearSessionTrust: async () => {
    const status = await mcpApi.clearSessionTrust();
    set({ status });
  },

  clearActivity: async () => {
    await mcpApi.clearActivity();
    set({ activity: [] });
  },

  closeTunnel: async (tunnelId: string) => {
    await mcpApi.closeTunnel(tunnelId);
    void get().refreshStatus();
  },

  setDrawerOpen: (open: boolean) => {
    set({ isDrawerOpen: open });
    if (open) {
      void get().refreshStatus();
      void get().refreshActivity();
    }
  },

  toggleDrawer: () => {
    const next = !get().isDrawerOpen;
    get().setDrawerOpen(next);
  },

  pushApproval: (req) =>
    set((s) => {
      if (s.pendingApprovals.some((r) => r.request_id === req.request_id)) return s;
      return { pendingApprovals: [...s.pendingApprovals, req] };
    }),

  removeApproval: (requestId) =>
    set((s) => ({
      pendingApprovals: s.pendingApprovals.filter((r) => r.request_id !== requestId),
    })),

  pushActivity: (entry) =>
    set((s) => ({
      activity: [entry, ...s.activity].slice(0, 100),
    })),

  setClients: (clients) =>
    set((s) => (s.status ? { status: { ...s.status, connected_clients: clients } } : s)),
}));

/** Subscribes to live MCP backend events (approvals, activity, clients) and syncs initial status. */
export function useMcpEvents(): void {
  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    const store = useMcpStore.getState();

    void store.refreshStatus();
    void store.refreshActivity();
    void store.refreshPendingApprovals();

    Promise.all([
      mcpApi.onApprovalRequest((req) => useMcpStore.getState().pushApproval(req)),
      mcpApi.onApprovalResolved((id) => useMcpStore.getState().removeApproval(id)),
      mcpApi.onActivity((entry) => {
        useMcpStore.getState().pushActivity(entry);
        void useMcpStore.getState().refreshStatus();
      }),
      mcpApi.onClientsUpdated((clients) => useMcpStore.getState().setClients(clients)),
    ])
      .then((fns) => {
        if (disposed) {
          fns.forEach((fn) => fn());
        } else {
          unlisteners.push(...fns);
        }
      })
      .catch(() => {});

    return () => {
      disposed = true;
      unlisteners.forEach((fn) => fn());
    };
  }, []);
}
