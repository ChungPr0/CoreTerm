use std::io::{self, BufRead, BufReader, Write};
use std::time::{Duration, Instant};

use crate::infra::os::startup::BACKGROUND_LAUNCH_FLAG;
use crate::infra::os::startup_prefs;

use super::pipe_security::default_mcp_pipe_name;
use super::protocol::dispatch_offline_rpc_line;

pub const MCP_BRIDGE_FLAG: &str = "--mcp";
const AUTO_WAKE_COOLDOWN: Duration = Duration::from_secs(10);
const AUTO_WAKE_POLL_INTERVAL: Duration = Duration::from_millis(100);
const AUTO_WAKE_MAX_WAIT: Duration = Duration::from_secs(3);

/// Runs the lightweight `coreterm.exe --mcp` stdio JSON-RPC 2.0 relay.
///
/// Connects lazily to the active CoreTerm GUI Named Pipe so MCP clients can start
/// before CoreTerm GUI is opened and immediately work once MCP is enabled.
#[cfg(windows)]
pub fn run_mcp_stdio_bridge() -> i32 {
    let pipe_name = default_mcp_pipe_name();
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut stdin_lock = stdin.lock();
    let mut stdout_lock = stdout.lock();

    let mut pipe: Option<BufReader<std::fs::File>> = try_open_pipe(&pipe_name);
    let mut cached_initialize: Option<String> = None;
    let mut last_auto_wake: Option<Instant> = None;
    let mut line = String::new();

    loop {
        line.clear();
        match stdin_lock.read_line(&mut line) {
            Ok(0) => break,
            Ok(_) => {}
            Err(_) => return 1,
        }

        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let is_init = is_jsonrpc_initialize(trimmed);
        if is_init {
            cached_initialize = Some(trimmed.to_string());
        }
        let is_notification = is_jsonrpc_notification(trimmed);

        // Try forwarding to the live CoreTerm GUI pipe (reconnecting lazily if needed).
        let mut forwarded = false;
        for attempt in 0..2 {
            if pipe.is_none() {
                pipe = try_open_pipe(&pipe_name)
                    .or_else(|| try_auto_wake_and_open_pipe(&pipe_name, &mut last_auto_wake));
                // Replay cached `initialize` after GUI restart / late startup so CoreTerm
                // captures the real AI client name & version instead of `coreterm.exe`.
                if !is_init {
                    if let (Some(ref mut p), Some(ref init_line)) = (&mut pipe, &cached_initialize)
                    {
                        if !replay_initialize(p, init_line) {
                            pipe = None;
                        }
                    }
                }
            }
            let Some(ref mut p) = pipe else {
                break;
            };

            let mut payload = String::with_capacity(trimmed.len() + 1);
            payload.push_str(trimmed);
            payload.push('\n');

            if p.get_mut().write_all(payload.as_bytes()).is_err() || p.get_mut().flush().is_err() {
                pipe = None;
                if attempt == 0 {
                    continue;
                }
                break;
            }

            if is_notification {
                forwarded = true;
                break;
            }

            let mut resp_line = String::new();
            match p.read_line(&mut resp_line) {
                Ok(0) | Err(_) => {
                    pipe = None;
                    if attempt == 0 {
                        continue;
                    }
                    break;
                }
                Ok(_) => {
                    if stdout_lock.write_all(resp_line.as_bytes()).is_err()
                        || stdout_lock.flush().is_err()
                    {
                        return 0;
                    }
                    forwarded = true;
                    break;
                }
            }
        }

        if !forwarded {
            if let Some(offline_resp) = dispatch_offline_rpc_line(trimmed) {
                if let Ok(mut out) = serde_json::to_string(&offline_resp) {
                    out.push('\n');
                    if stdout_lock.write_all(out.as_bytes()).is_err()
                        || stdout_lock.flush().is_err()
                    {
                        return 0;
                    }
                }
            }
        }
    }

    0
}

#[cfg(not(windows))]
pub fn run_mcp_stdio_bridge() -> i32 {
    eprintln!("CoreTerm MCP stdio bridge is currently supported on Windows only.");
    1
}

#[cfg(windows)]
fn try_auto_wake_and_open_pipe(
    pipe_name: &str,
    last_attempt: &mut Option<Instant>,
) -> Option<BufReader<std::fs::File>> {
    if let Some(prev) = *last_attempt {
        if prev.elapsed() < AUTO_WAKE_COOLDOWN {
            return None;
        }
    }
    let prefs = startup_prefs::read_startup_prefs_early();
    if !prefs.mcp_enabled || !prefs.mcp_background_enabled {
        return None;
    }
    *last_attempt = Some(Instant::now());

    let exe = std::env::current_exe().ok()?;
    use std::os::windows::process::CommandExt;
    let mut cmd = std::process::Command::new(exe);
    cmd.arg(BACKGROUND_LAUNCH_FLAG)
        .creation_flags(crate::infra::os::CREATE_NO_WINDOW);
    if cmd.spawn().is_err() {
        return None;
    }

    let deadline = Instant::now() + AUTO_WAKE_MAX_WAIT;
    while Instant::now() < deadline {
        std::thread::sleep(AUTO_WAKE_POLL_INTERVAL);
        if let Some(p) = try_open_pipe(pipe_name) {
            return Some(p);
        }
    }
    None
}

#[cfg(windows)]
fn try_open_pipe(pipe_name: &str) -> Option<BufReader<std::fs::File>> {
    use std::fs::OpenOptions;
    OpenOptions::new()
        .read(true)
        .write(true)
        .open(pipe_name)
        .ok()
        .map(BufReader::new)
}

#[cfg(windows)]
fn replay_initialize(pipe: &mut BufReader<std::fs::File>, init_line: &str) -> bool {
    let mut payload = String::with_capacity(init_line.len() + 1);
    payload.push_str(init_line);
    payload.push('\n');
    if pipe.get_mut().write_all(payload.as_bytes()).is_err() || pipe.get_mut().flush().is_err() {
        return false;
    }
    let mut discard = String::new();
    matches!(pipe.read_line(&mut discard), Ok(n) if n > 0)
}

fn is_jsonrpc_initialize(line: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(line)
        .ok()
        .and_then(|v| v.get("method").and_then(|m| m.as_str()).map(|m| m == "initialize"))
        .unwrap_or(false)
}

fn is_jsonrpc_notification(line: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(line)
        .ok()
        .map(|v| v.get("id").is_none())
        .unwrap_or(false)
}
