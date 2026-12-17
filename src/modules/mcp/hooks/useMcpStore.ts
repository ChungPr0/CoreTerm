import { useEffect } from "react";
import { create } from "zustand";
import {
  mcpApi,
  type McpActivityEntryDto,
  type McpApprovalDecision,
  type McpApprovalRequestDto,
  type McpStatusDto,
} from "../api/mcpApi";

interface McpStoreState {
  status: McpStatusDto | null;
  activity: McpActivityEntryDto[];
  pendingApprovals: McpApprovalRequestDto[];
  isDrawerOpen: boolean;
  refreshStatus: () => Promise<void>;
  refreshActivity: () => Promise<void>;
  setEnabled: (enabled: boolean) => Promise<McpStatusDto>;
  resolveApproval: (requestId: string, decision: McpApprovalDecision) => Promise<void>;
  clearSessionTrust: () => Promise<void>;
  clearActivity: () => Promise<void>;
  closeTunnel: (tunnelId: string) => Promise<void>;
  setDrawerOpen: (open: boolean) => void;
  toggleDrawer: () => void;
  pushApproval: (req: McpApprovalRequestDto) => void;
  removeApproval: (requestId: string) => void;
  pushActivity: (entry: McpActivityEntryDto) => void;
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
}));

/** Subscribes to live MCP backend events (approvals, activity) and syncs initial status. */
export function useMcpEvents(): void {
  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    const store = useMcpStore.getState();

    void store.refreshStatus();
    void store.refreshActivity();

    Promise.all([
      mcpApi.onApprovalRequest((req) => useMcpStore.getState().pushApproval(req)),
      mcpApi.onApprovalResolved((id) => useMcpStore.getState().removeApproval(id)),
      mcpApi.onActivity((entry) => {
        useMcpStore.getState().pushActivity(entry);
        void useMcpStore.getState().refreshStatus();
      }),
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
