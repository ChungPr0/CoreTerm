pub mod policy;
pub mod server;

use std::io::{self, Write};
use zeroize::Zeroizing;

pub use policy::{
    classify_askpass_prompt, decide_askpass_action, AskpassDecision, AskpassPolicyState,
    AskpassPromptKind,
};
pub use server::{
    is_valid_askpass_pipe_name, request_askpass_secret, spawn_askpass_server, AskpassServerHandle,
};

pub const ASKPASS_FLAG: &str = "--coreterm-askpass";
pub const ENV_ASKPASS_MODE: &str = "CORETERM_ASKPASS_MODE";
pub const ENV_ASKPASS_PIPE: &str = "CORETERM_ASKPASS_PIPE";
pub const ENV_ASKPASS_TOKEN: &str = "CORETERM_ASKPASS_TOKEN";

pub fn should_run_askpass_helper() -> bool {
    std::env::var_os(ENV_ASKPASS_MODE).is_some_and(|v| v == "1")
        && std::env::var_os(ENV_ASKPASS_PIPE).is_some()
        && std::env::var_os(ENV_ASKPASS_TOKEN).is_some()
}

pub(crate) fn extract_helper_prompt_from_args(args: &[String]) -> String {
    if args.first().map(String::as_str) == Some(ASKPASS_FLAG) {
        args.get(1).cloned().unwrap_or_default()
    } else {
        args.first().cloned().unwrap_or_default()
    }
}

pub fn run_askpass_helper() -> i32 {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let prompt = extract_helper_prompt_from_args(&args);

    let Ok(pipe_name) = std::env::var(ENV_ASKPASS_PIPE) else {
        return 1;
    };
    let Ok(raw_token) = std::env::var(ENV_ASKPASS_TOKEN) else {
        return 1;
    };
    let token = Zeroizing::new(raw_token);

    match request_askpass_secret(&pipe_name, &token, &prompt) {
        Ok(Some(secret)) => {
            let mut stdout = io::stdout().lock();
            if stdout.write_all(secret.as_bytes()).is_err()
                || stdout.write_all(b"\n").is_err()
                || stdout.flush().is_err()
            {
                return 1;
            }
            0
        }
        Ok(None) | Err(_) => 1,
    }
}
