use serde_json::{json, Value};

pub fn all_tool_definitions() -> Value {
    json!({
        "tools": [
            {
                "name": "coreterm_status",
                "description": "Check CoreTerm MCP server connectivity, version, saved host count, active tunnels, and pending approval count.",
                "inputSchema": {
                    "type": "object",
                    "properties": {},
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_list_tabs",
                "description": "List all open tabs in CoreTerm (SSH terminals, local shells, SFTP, editor, settings) including which tab is active and whether the user has selected text.",
                "inputSchema": {
                    "type": "object",
                    "properties": {},
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_read_tab_output",
                "description": "Read clean rendered terminal output and any highlighted text selection from an open CoreTerm tab (defaults to the currently active tab). Useful for inspecting errors or Docker logs already visible on screen without copy-pasting.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "tab_id": { "type": "string", "description": "Optional tab_id from coreterm_list_tabs; defaults to the active tab" },
                        "tail_lines": { "type": "integer", "minimum": 1, "maximum": 1000, "description": "Number of recent rendered lines to return (default 120)" },
                        "grep": { "type": "string", "description": "Optional case-insensitive substring filter applied to lines" }
                    },
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_send_tab_input",
                "description": "Send a command, interactive prompt response, or control key directly into an open connected CoreTerm terminal/SSH tab (defaults to the active tab), then wait briefly for output to settle and return the new rendered lines. First write to a tab prompts for user approval in CoreTerm UI (with optional per-tab session trust); destructive commands and session-exit inputs (ctrl+d, exit, logout) always prompt.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "tab_id": { "type": "string", "description": "Optional tab_id from coreterm_list_tabs; defaults to the active tab" },
                        "input": { "type": "string", "description": "Text or command to type into the tab PTY" },
                        "submit": { "type": "boolean", "description": "Press Enter after typing input (default true). Set false to prefill the command and focus the tab for the user to review and press Enter manually." },
                        "key": { "type": "string", "enum": ["ctrl+c", "ctrl+d", "ctrl+z", "ctrl+l", "esc", "enter", "tab", "up", "down", "left", "right"], "description": "Optional control/navigation key to send (alone or after input)" },
                        "wait_ms": { "type": "integer", "minimum": 0, "maximum": 30000, "description": "Max milliseconds to wait for terminal output to settle before returning (default 4000)" },
                        "tail_lines": { "type": "integer", "minimum": 1, "maximum": 500, "description": "Number of recent rendered lines to return after sending input (default 80)" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown in CoreTerm's approval dialog" }
                    },
                    "required": ["reason"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_list_hosts",
                "description": "List all saved SSH hosts in CoreTerm (metadata only; secrets and private keys are never returned).",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "group": { "type": "string", "description": "Optional group name filter" },
                        "search": { "type": "string", "description": "Optional search query matching alias, host, or username" }
                    },
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_list_ssh_keys",
                "description": "List SSH key metadata stored in CoreTerm Key Vault (ID, name, type, fingerprint only; private key material is never exposed).",
                "inputSchema": {
                    "type": "object",
                    "properties": {},
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_upsert_host",
                "description": "Create or update a saved SSH host profile in CoreTerm. Requires user approval in CoreTerm UI.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "id": { "type": "string", "description": "Existing host ID to update; omit to create a new host" },
                        "alias": { "type": "string" },
                        "host": { "type": "string" },
                        "port": { "type": "integer", "minimum": 1, "maximum": 65535 },
                        "username": { "type": "string" },
                        "group_name": { "type": "string" },
                        "tags": { "type": "array", "items": { "type": "string" } },
                        "auth_method": { "type": "string", "enum": ["SSH_KEY", "PASSWORD"] },
                        "ssh_key_id": { "type": "string", "description": "Vault SSH key ID from coreterm_list_ssh_keys" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown in CoreTerm's approval dialog" }
                    },
                    "required": ["alias", "host", "username", "reason"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_delete_host",
                "description": "Delete a saved SSH host profile from CoreTerm. Always requires explicit user approval.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "host": { "type": "string", "description": "Host ID or exact alias" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown in CoreTerm's approval dialog" }
                    },
                    "required": ["host", "reason"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_ssh_exec",
                "description": "Execute a non-interactive SSH command on a saved CoreTerm host over an isolated russh channel (returns exit_code, stdout, stderr without disturbing open PTY tabs). Read-only inspection commands run automatically; mutating/sudo/sensitive commands prompt in CoreTerm UI.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "host": { "type": "string", "description": "Host ID or alias from coreterm_list_hosts" },
                        "command": { "type": "string", "description": "Shell command to execute" },
                        "cwd": { "type": "string", "description": "Optional remote working directory" },
                        "sudo": { "type": "boolean", "description": "Run via sudo (CoreTerm handles sudo password securely via UI prompt)" },
                        "timeout_sec": { "type": "integer", "minimum": 1, "maximum": 300, "description": "Timeout in seconds (default 30, max 300)" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown in CoreTerm's approval dialog if confirmation is needed" }
                    },
                    "required": ["host", "command", "reason"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_sftp_list_dir",
                "description": "List files and directories on a remote SSH host over SFTP.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "host": { "type": "string", "description": "Host ID or alias" },
                        "path": { "type": "string", "description": "Remote directory path (default '~')" },
                        "sudo": { "type": "boolean", "description": "Use elevated sudo SFTP session" },
                        "reason": { "type": "string", "description": "Optional brief purpose shown if sudo approval is required" }
                    },
                    "required": ["host"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_sftp_read_file",
                "description": "Read a UTF-8 text file (such as docker-compose.yml, nginx.conf, logs) from a remote host over SFTP. Sensitive files (.env, keys, secrets) trigger CoreTerm UI approval with optional secret redaction.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "host": { "type": "string", "description": "Host ID or alias" },
                        "path": { "type": "string", "description": "Remote file path" },
                        "start_line": { "type": "integer", "minimum": 1 },
                        "end_line": { "type": "integer", "minimum": 1 },
                        "sudo": { "type": "boolean" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown if sensitive-file or sudo approval is required" }
                    },
                    "required": ["host", "path"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_sftp_write_file",
                "description": "Write UTF-8 text content to a remote file over SFTP. Always requires user approval in CoreTerm UI.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "host": { "type": "string", "description": "Host ID or alias" },
                        "path": { "type": "string", "description": "Remote file path" },
                        "content": { "type": "string", "description": "Full UTF-8 file content to write" },
                        "sudo": { "type": "boolean" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown in CoreTerm's approval dialog" }
                    },
                    "required": ["host", "path", "content", "reason"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_sftp_delete",
                "description": "Delete a remote file or empty directory over SFTP. Always requires explicit user approval.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "host": { "type": "string", "description": "Host ID or alias" },
                        "path": { "type": "string", "description": "Remote path to delete" },
                        "sudo": { "type": "boolean" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown in CoreTerm's approval dialog" }
                    },
                    "required": ["host", "path", "reason"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_list_tunnels",
                "description": "List active ephemeral MCP port-forwarding tunnels and saved host port-forwarding rules.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "host": { "type": "string", "description": "Optional host ID or alias to filter saved rules" }
                    },
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_open_tunnel",
                "description": "Open a live local TCP port forward (127.0.0.1:bind_port -> target_host:target_port) over SSH immediately without reconnecting open terminal tabs. Optionally persists the rule to the host profile. Requires user approval in CoreTerm UI.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "host": { "type": "string", "description": "Host ID or alias" },
                        "bind_address": { "type": "string", "description": "Local bind address (default '127.0.0.1')" },
                        "bind_port": { "type": "integer", "minimum": 1, "maximum": 65535 },
                        "target_host": { "type": "string", "description": "Remote destination host (default '127.0.0.1')" },
                        "target_port": { "type": "integer", "minimum": 1, "maximum": 65535 },
                        "label": { "type": "string", "description": "Optional human-readable label (e.g. 'Uptime Kuma Web')" },
                        "persist_rule": { "type": "boolean", "description": "Also save this LOCAL forward permanently on the host profile (default false)" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown in CoreTerm's approval dialog" }
                    },
                    "required": ["host", "bind_port", "target_port", "reason"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_close_tunnel",
                "description": "Close an active ephemeral MCP tunnel (by tunnel_id or bind_port) or delete a saved port-forwarding rule (by rule_id). Requires user approval.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "tunnel_id": { "type": "string", "description": "Active ephemeral tunnel ID from coreterm_list_tunnels" },
                        "bind_port": { "type": "integer", "minimum": 1, "maximum": 65535, "description": "Local bind port of an active ephemeral tunnel" },
                        "rule_id": { "type": "string", "description": "Saved host port-forwarding rule ID to delete" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown in CoreTerm's approval dialog" }
                    },
                    "additionalProperties": false
                }
            }
        ]
    })
}
