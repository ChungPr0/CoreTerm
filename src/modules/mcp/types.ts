export type McpApprovalDecision =
  | "allow_once"
  | "allow_redacted"
  | "allow_session_for_host"
  | "deny";

export type McpActivityStatus = "SUCCESS" | "REDACTED" | "DENIED" | "ERROR";

export interface McpClientInfoDto {
  client_id: string;
  client_name: string;
  client_version: string | null;
  protocol_version: string | null;
  transport: string;
  pid: number | null;
  process_name: string | null;
  connected: boolean;
  connected_at_ms: number;
  last_active_at_ms: number;
  disconnected_at_ms: number | null;
  call_count: number;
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
  background_enabled: boolean;
  stdio_auto_wake_enabled: boolean;
  pipe_name: string;
  executable_path: string;
  http_enabled: boolean;
  http_running: boolean;
  http_port: number;
  http_url: string;
  http_sse_url: string;
  http_token: string;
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
  reason?: string | null;
  summary: string;
  detail: string;
  can_redact: boolean;
  can_trust_session: boolean;
  created_at_ms: number;
}

export interface McpActivityEntryDto {
  id: string;
  timestamp_ms: number;
  client_id: string | null;
  client_name: string | null;
  client_version: string | null;
  tool_name: string;
  target: string | null;
  summary: string;
  status: McpActivityStatus | string;
  duration_ms: number;
  request_json: string;
  response_json: string;
  detail: string | null;
}

export interface McpTabQueryEventDto {
  request_id: string;
  action: "list_tabs" | "read_tab_output" | "focus_tab";
  tab_id?: string;
  tail_lines?: number;
  grep?: string;
}
