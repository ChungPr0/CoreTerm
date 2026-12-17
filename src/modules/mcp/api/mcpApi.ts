import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type McpApprovalDecision =
  | "allow_once"
  | "allow_redacted"
  | "allow_session_for_host"
  | "deny";

export interface McpClientInfoDto {
  client_id: string;
  pid: number | null;
  process_name: string | null;
  connected_at_ms: number;
}

export interface McpTunnelDto {
  tunnel_id: string;
  host_id: string;
  host_alias: string;
  bind_address: string;
  bind_port: number;
  target_host: string;
  target_port: number;
  created_at_ms: number;
}

export interface McpStatusDto {
  enabled: boolean;
  running: boolean;
  pipe_name: string;
  executable_path: string;
  connected_clients: McpClientInfoDto[];
  pending_approvals: number;
  trusted_hosts: string[];
  active_tunnels: McpTunnelDto[];
}

export interface McpApprovalRequestDto {
  request_id: string;
  tool_name: string;
  host_id: string | null;
  host_label: string | null;
  client_name: string | null;
  risk_level: "read_only" | "sensitive_read" | "approval_required" | "destructive";
  summary: string;
  detail: string;
  can_redact: boolean;
  can_trust_session: boolean;
  created_at_ms: number;
}

export interface McpActivityEntryDto {
  id: string;
  timestamp_ms: number;
  client_name: string | null;
  tool_name: string;
  host_label: string | null;
  summary: string;
  status: string;
  duration_ms: number;
  detail: string | null;
}

export interface McpTabQueryEventDto {
  request_id: string;
  action: "list_tabs" | "read_tab_output";
  tab_id?: string;
  tail_lines?: number;
  grep?: string;
}

export const mcpApi = {
  getStatus: () => invoke<McpStatusDto>("mcp_get_status"),
  setEnabled: (enabled: boolean) => invoke<McpStatusDto>("mcp_set_enabled", { enabled }),
  resolveApproval: (requestId: string, decision: McpApprovalDecision) =>
    invoke<boolean>("mcp_resolve_approval", { request_id: requestId, decision }),
  resolveTabQuery: (requestId: string, payload: unknown) =>
    invoke<boolean>("mcp_resolve_tab_query", { request_id: requestId, payload }),
  listActivity: () => invoke<McpActivityEntryDto[]>("mcp_list_activity"),
  clearActivity: () => invoke<void>("mcp_clear_activity"),
  clearSessionTrust: () => invoke<McpStatusDto>("mcp_clear_session_trust"),
  listTunnels: () => invoke<McpTunnelDto[]>("mcp_list_tunnels"),
  closeTunnel: (tunnelId: string) =>
    invoke<boolean>("mcp_close_tunnel", { tunnel_id: tunnelId }),
  onApprovalRequest: (cb: (req: McpApprovalRequestDto) => void): Promise<UnlistenFn> =>
    listen<McpApprovalRequestDto>("mcp:approval_request", (e) => cb(e.payload)),
  onApprovalResolved: (cb: (requestId: string) => void): Promise<UnlistenFn> =>
    listen<string>("mcp:approval_resolved", (e) => cb(e.payload)),
  onActivity: (cb: (entry: McpActivityEntryDto) => void): Promise<UnlistenFn> =>
    listen<McpActivityEntryDto>("mcp:activity", (e) => cb(e.payload)),
  onTabQuery: (cb: (query: McpTabQueryEventDto) => void): Promise<UnlistenFn> =>
    listen<McpTabQueryEventDto>("mcp:tab_query", (e) => cb(e.payload)),
};
