use zeroize::Zeroizing;

use crate::pty::expect::{extract_algo_and_fingerprint, extract_last_non_empty_line};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AskpassPromptKind {
    HostKeyConfirm {
        algorithm: String,
        fingerprint: String,
        reason: String,
    },
    Passphrase,
    Password,
    InteractiveChallenge,
}

#[derive(Debug, Clone)]
pub struct AskpassPolicyState {
    pub auth_method: String,
    pub host_pw_mode: String,
    pub password_attempts: u8,
    pub passphrase_attempts: u8,
}

#[derive(Debug)]
pub enum AskpassDecision {
    AutoFill(Zeroizing<String>),
    PromptUserSecret {
        prompt_type: &'static str,
        prompt_text: String,
        attempt: u8,
        is_reusable: bool,
        clear_cached_secret: bool,
    },
    PromptHostKey {
        algorithm: String,
        fingerprint: String,
        reason: String,
    },
}

fn is_ssh_passphrase_prompt(line: &str) -> bool {
    let lower = line.trim().to_ascii_lowercase();
    lower.starts_with("enter passphrase for key") && lower.ends_with(':')
}

fn is_ssh_password_prompt(line: &str) -> bool {
    let trimmed = line.trim();
    let lower = trimmed.to_lowercase();
    if !lower.ends_with(':') || lower.contains("[sudo]") {
        return false;
    }
    lower.contains("'s password:")
        || lower.contains("’s password:")
        || lower == "password:"
        || lower == "enter password:"
        || lower.ends_with(") password:")
}

pub fn classify_askpass_prompt(prompt: &str) -> AskpassPromptKind {
    let lower = prompt.to_lowercase();
    if lower.contains("continue connecting (yes/no") {
        let (algorithm, fingerprint) = extract_algo_and_fingerprint(prompt);
        return AskpassPromptKind::HostKeyConfirm {
            algorithm,
            fingerprint,
            reason: "FIRST_TIME_CONNECT".to_string(),
        };
    }

    let last_line = extract_last_non_empty_line(prompt);
    if is_ssh_passphrase_prompt(&last_line) {
        return AskpassPromptKind::Passphrase;
    }
    if is_ssh_password_prompt(&last_line) {
        return AskpassPromptKind::Password;
    }
    AskpassPromptKind::InteractiveChallenge
}

pub fn decide_askpass_action<FPw, FSavedPw, FPass, FSavedPass>(
    state: &mut AskpassPolicyState,
    prompt: &str,
    lookup_tab_pw: FPw,
    lookup_saved_pw: FSavedPw,
    lookup_tab_pass: FPass,
    lookup_saved_pass: FSavedPass,
) -> AskpassDecision
where
    FPw: FnOnce() -> Option<Zeroizing<String>>,
    FSavedPw: FnOnce() -> Option<Zeroizing<String>>,
    FPass: FnOnce() -> Option<Zeroizing<String>>,
    FSavedPass: FnOnce() -> Option<Zeroizing<String>>,
{
    let prompt_text = extract_last_non_empty_line(prompt);
    match classify_askpass_prompt(prompt) {
        AskpassPromptKind::HostKeyConfirm {
            algorithm,
            fingerprint,
            reason,
        } => AskpassDecision::PromptHostKey {
            algorithm,
            fingerprint,
            reason,
        },
        AskpassPromptKind::Password => {
            state.password_attempts = state.password_attempts.saturating_add(1);
            let attempt = state.password_attempts;
            if state.auth_method == "PASSWORD" && attempt == 1 {
                let secret = lookup_tab_pw().or_else(|| match state.host_pw_mode.as_str() {
                    "SAVED" => lookup_saved_pw(),
                    "NONE" => Some(Zeroizing::new(String::new())),
                    _ => None,
                });
                if let Some(secret) = secret {
                    return AskpassDecision::AutoFill(secret);
                }
            }
            AskpassDecision::PromptUserSecret {
                prompt_type: "PASSWORD",
                prompt_text,
                attempt,
                is_reusable: state.auth_method == "PASSWORD",
                clear_cached_secret: attempt > 1,
            }
        }
        AskpassPromptKind::Passphrase => {
            state.passphrase_attempts = state.passphrase_attempts.saturating_add(1);
            let attempt = state.passphrase_attempts;
            if state.auth_method == "SSH_KEY" && attempt == 1 {
                if let Some(secret) = lookup_tab_pass().or_else(lookup_saved_pass) {
                    return AskpassDecision::AutoFill(secret);
                }
            }
            AskpassDecision::PromptUserSecret {
                prompt_type: "KEY_PASSPHRASE",
                prompt_text,
                attempt,
                is_reusable: state.auth_method == "SSH_KEY",
                clear_cached_secret: attempt > 1,
            }
        }
        AskpassPromptKind::InteractiveChallenge => AskpassDecision::PromptUserSecret {
            prompt_type: "PASSWORD",
            prompt_text: if prompt_text.is_empty() {
                prompt.trim().to_string()
            } else {
                prompt_text
            },
            attempt: 1,
            is_reusable: false,
            clear_cached_secret: false,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_host_key_passphrase_password_and_2fa_prompts() {
        assert_eq!(
            classify_askpass_prompt(
                "The authenticity of host '10.0.0.1' can't be established.\nED25519 key fingerprint is SHA256:xyz.\nAre you sure you want to continue connecting (yes/no/[fingerprint])? "
            ),
            AskpassPromptKind::HostKeyConfirm {
                algorithm: "ED25519".to_string(),
                fingerprint: "SHA256:xyz".to_string(),
                reason: "FIRST_TIME_CONNECT".to_string(),
            }
        );
        assert_eq!(
            classify_askpass_prompt("Enter passphrase for key '/home/dev/.ssh/id_ed25519': "),
            AskpassPromptKind::Passphrase
        );
        assert_eq!(
            classify_askpass_prompt("deploy@10.0.0.2's password: "),
            AskpassPromptKind::Password
        );
        assert_eq!(
            classify_askpass_prompt("Verification code: "),
            AskpassPromptKind::InteractiveChallenge
        );
        assert_eq!(
            classify_askpass_prompt("One-time password (OATH) for deploy: "),
            AskpassPromptKind::InteractiveChallenge
        );
    }

    #[test]
    fn policy_auto_fills_only_matching_auth_mode_once_and_never_autofills_2fa() {
        let mut pw_state = AskpassPolicyState {
            auth_method: "PASSWORD".to_string(),
            host_pw_mode: "SAVED".to_string(),
            password_attempts: 0,
            passphrase_attempts: 0,
        };

        let d1 = decide_askpass_action(
            &mut pw_state,
            "deploy@10.0.0.1's password: ",
            || None,
            || Some(Zeroizing::new("s3cr3t".to_string())),
            || Some(Zeroizing::new("key-pass".to_string())),
            || Some(Zeroizing::new("key-pass".to_string())),
        );
        assert!(matches!(d1, AskpassDecision::AutoFill(ref s) if s.as_str() == "s3cr3t"));

        let d2 = decide_askpass_action(
            &mut pw_state,
            "deploy@10.0.0.1's password: ",
            || Some(Zeroizing::new("stale".to_string())),
            || Some(Zeroizing::new("s3cr3t".to_string())),
            || None,
            || None,
        );
        assert!(matches!(
            d2,
            AskpassDecision::PromptUserSecret {
                prompt_type: "PASSWORD",
                attempt: 2,
                is_reusable: true,
                clear_cached_secret: true,
                ..
            }
        ));

        let d3 = decide_askpass_action(
            &mut pw_state,
            "Enter passphrase for key '/id_ed25519': ",
            || Some(Zeroizing::new("s3cr3t".to_string())),
            || Some(Zeroizing::new("s3cr3t".to_string())),
            || Some(Zeroizing::new("key-pass".to_string())),
            || Some(Zeroizing::new("key-pass".to_string())),
        );
        assert!(matches!(
            d3,
            AskpassDecision::PromptUserSecret {
                prompt_type: "KEY_PASSPHRASE",
                is_reusable: false,
                ..
            }
        ));

        let d4 = decide_askpass_action(
            &mut pw_state,
            "Verification code: ",
            || Some(Zeroizing::new("s3cr3t".to_string())),
            || Some(Zeroizing::new("s3cr3t".to_string())),
            || None,
            || None,
        );
        assert!(matches!(
            d4,
            AskpassDecision::PromptUserSecret {
                prompt_type: "PASSWORD",
                is_reusable: false,
                ..
            }
        ));
    }

    #[test]
    fn policy_auto_fills_empty_password_once_when_mode_is_none_then_prompts() {
        let mut state = AskpassPolicyState {
            auth_method: "PASSWORD".to_string(),
            host_pw_mode: "NONE".to_string(),
            password_attempts: 0,
            passphrase_attempts: 0,
        };

        let d1 = decide_askpass_action(
            &mut state,
            "root@10.0.0.1's password: ",
            || None,
            || None,
            || None,
            || None,
        );
        assert!(matches!(d1, AskpassDecision::AutoFill(ref s) if s.as_str().is_empty()));

        let d2 = decide_askpass_action(
            &mut state,
            "root@10.0.0.1's password: ",
            || None,
            || None,
            || None,
            || None,
        );
        assert!(matches!(
            d2,
            AskpassDecision::PromptUserSecret {
                prompt_type: "PASSWORD",
                attempt: 2,
                is_reusable: true,
                clear_cached_secret: true,
                ..
            }
        ));
    }
}
