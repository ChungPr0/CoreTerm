import {
  EVENT_MCP_ACTIVITY,
  EVENT_MCP_APPROVAL_REQUEST,
  EVENT_MCP_APPROVAL_RESOLVED,
  EVENT_MCP_CLIENTS_UPDATED,
  EVENT_MCP_TAB_QUERY,
} from "@/shared/api/ipcEvents";
import { invoke, listenEvent, type UnlistenFn } from "@/shared/api/tauriClient";
import type {
  McpActivityEntryDto,
  McpActivityStatus,
  McpApprovalDecision,
  McpApprovalRequestDto,
  McpClientInfoDto,
  McpStatusDto,
  McpTabQueryEventDto,
  McpTunnelDto,
} from "../types";

export type {
  McpActivityEntryDto,
  McpActivityStatus,
  McpApprovalDecision,
  McpApprovalRequestDto,
  McpClientInfoDto,
  McpStatusDto,
  McpTabQueryEventDto,
  McpTunnelDto,
};

export const mcpApi = {
  getStatus: () => invoke<McpStatusDto>("mcp_get_status"),
  setEnabled: (enabled: boolean) => invoke<McpStatusDto>("mcp_set_enabled", { enabled }),
  setBackgroundEnabled: (enabled: boolean) =>
    invoke<McpStatusDto>("mcp_set_background_enabled", { enabled }),
  setStdioAutoWakeEnabled: (enabled: boolean) =>
    invoke<McpStatusDto>("mcp_set_stdio_auto_wake_enabled", { enabled }),
  setHttpConfig: (enabled: boolean, port: number) =>
    invoke<McpStatusDto>("mcp_set_http_config", { enabled, port }),
  regenerateHttpToken: () => invoke<McpStatusDto>("mcp_regenerate_http_token"),
  clearDisconnectedClients: () =>
    invoke<McpClientInfoDto[]>("mcp_clear_disconnected_clients"),
  resolveApproval: (requestId: string, decision: McpApprovalDecision) =>
    invoke<boolean>("mcp_resolve_approval", { request_id: requestId, decision }),
  listPendingApprovals: () =>
    invoke<McpApprovalRequestDto[]>("mcp_list_pending_approvals"),
  presentApprovalPopup: (height: number) =>
    invoke<void>("mcp_present_approval_popup", { height }),
  resolveTabQuery: (requestId: string, payload: unknown) =>
    invoke<boolean>("mcp_resolve_tab_query", { request_id: requestId, payload }),
  listActivity: () => invoke<McpActivityEntryDto[]>("mcp_list_activity"),
  clearActivity: () => invoke<void>("mcp_clear_activity"),
  clearSessionTrust: () => invoke<McpStatusDto>("mcp_clear_session_trust"),
  closeTunnel: (tunnelId: string) =>
    invoke<boolean>("mcp_close_tunnel", { tunnel_id: tunnelId }),
  onApprovalRequest: (cb: (req: McpApprovalRequestDto) => void): Promise<UnlistenFn> =>
    listenEvent<McpApprovalRequestDto>(EVENT_MCP_APPROVAL_REQUEST, cb),
  onApprovalResolved: (cb: (requestId: string) => void): Promise<UnlistenFn> =>
    listenEvent<string>(EVENT_MCP_APPROVAL_RESOLVED, cb),
  onActivity: (cb: (entry: McpActivityEntryDto) => void): Promise<UnlistenFn> =>
    listenEvent<McpActivityEntryDto>(EVENT_MCP_ACTIVITY, cb),
  onClientsUpdated: (cb: (clients: McpClientInfoDto[]) => void): Promise<UnlistenFn> =>
    listenEvent<McpClientInfoDto[]>(EVENT_MCP_CLIENTS_UPDATED, cb),
  onTabQuery: (cb: (query: McpTabQueryEventDto) => void): Promise<UnlistenFn> =>
    listenEvent<McpTabQueryEventDto>(EVENT_MCP_TAB_QUERY, cb),
};
