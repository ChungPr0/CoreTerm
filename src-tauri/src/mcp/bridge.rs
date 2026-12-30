use std::io::{self, BufRead, BufReader, Write};
use std::process::Stdio;
use std::time::{Duration, Instant};

use crate::infra::os::startup::BACKGROUND_LAUNCH_FLAG;
use crate::infra::os::startup_prefs;

use super::pipe_security::default_mcp_pipe_name;
use super::protocol::{
    dispatch_offline_rpc_line, is_jsonrpc_initialize, is_jsonrpc_notification, is_jsonrpc_tool_call,
};

pub const MCP_BRIDGE_FLAG: &str = "--mcp";
const AUTO_WAKE_COOLDOWN: Duration = Duration::from_secs(10);
const AUTO_WAKE_POLL_INTERVAL: Duration = Duration::from_millis(100);
const AUTO_WAKE_MAX_WAIT: Duration = Duration::from_secs(15);
#[cfg(windows)]
const PIPE_BUSY_ERROR_CODE: i32 = 231;
#[cfg(windows)]
const PIPE_BUSY_RETRY_WAIT: Duration = Duration::from_millis(25);
#[cfg(windows)]
const PIPE_BUSY_MAX_RETRIES: usize = 20;

/// Lightweight `coreterm.exe --mcp` stdio JSON-RPC 2.0 relay that connects lazily to the GUI Named Pipe.
#[cfg(windows)]
pub fn run_mcp_stdio_bridge() -> i32 {
    let pipe_name = default_mcp_pipe_name();
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut stdin_lock = stdin.lock();
    let mut stdout_lock = stdout.lock();

    let mut pipe: Option<BufReader<std::fs::File>> = None;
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
        let is_tool_call = is_jsonrpc_tool_call(trimmed);
        let is_notification = is_jsonrpc_notification(trimmed);

        let mut forwarded = false;
        for attempt in 0..2 {
            if pipe.is_none() {
                pipe = try_open_pipe(&pipe_name).or_else(|| {
                    if is_tool_call {
                        try_auto_wake_and_open_pipe(&pipe_name, &mut last_auto_wake)
                    } else {
                        None
                    }
                });
                // Replay cached `initialize` after GUI restart so CoreTerm captures the real AI client name & version.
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

fn should_auto_wake(prefs: &startup_prefs::StartupPrefs, is_tool_call: bool) -> bool {
    is_tool_call
        && prefs.mcp_enabled
        && prefs.mcp_background_enabled
        && prefs.mcp_stdio_auto_wake_enabled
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
    if !should_auto_wake(&prefs, true) {
        return None;
    }
    *last_attempt = Some(Instant::now());

    let exe = std::env::current_exe().ok()?;
    use std::os::windows::process::CommandExt;
    let mut cmd = std::process::Command::new(exe);
    // Detach stdio so the background GUI never inherits or writes logs onto the MCP JSON-RPC stdout pipe.
    cmd.arg(BACKGROUND_LAUNCH_FLAG)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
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
    for attempt in 0..=PIPE_BUSY_MAX_RETRIES {
        match std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(pipe_name)
        {
            Ok(file) => return Some(BufReader::new(file)),
            Err(err)
                if err.raw_os_error() == Some(PIPE_BUSY_ERROR_CODE)
                    && attempt < PIPE_BUSY_MAX_RETRIES =>
            {
                std::thread::sleep(PIPE_BUSY_RETRY_WAIT);
            }
            Err(_) => return None,
        }
    }
    None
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_wake_requires_tool_call_and_all_three_flags() {
        let mut prefs = startup_prefs::StartupPrefs {
            mcp_enabled: true,
            mcp_background_enabled: true,
            mcp_stdio_auto_wake_enabled: false,
            ..Default::default()
        };
        assert!(!should_auto_wake(&prefs, true));
        assert!(!should_auto_wake(&prefs, false));

        prefs.mcp_stdio_auto_wake_enabled = true;
        assert!(should_auto_wake(&prefs, true));
        assert!(!should_auto_wake(&prefs, false));

        prefs.mcp_background_enabled = false;
        assert!(!should_auto_wake(&prefs, true));

        prefs.mcp_background_enabled = true;
        prefs.mcp_enabled = false;
        assert!(!should_auto_wake(&prefs, true));
    }

    #[test]
    fn detects_only_tools_call_requests() {
        assert!(is_jsonrpc_tool_call(
            r#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{}}"#
        ));
        assert!(!is_jsonrpc_tool_call(
            r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#
        ));
        assert!(!is_jsonrpc_tool_call(
            r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#
        ));
        assert!(!is_jsonrpc_tool_call("not json"));
    }
}
