use std::net::TcpListener;
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use crate::core::defaults::PRIVILEGED_PORT_THRESHOLD;
use crate::core::net_rules::{normalize_bind_addr, validate_and_normalize_bind_address};
use crate::infra::os::resolve_process_name;
#[cfg(windows)]
use crate::infra::os::CREATE_NO_WINDOW;
use crate::ipc::dto::{PortForwardRuleDto, PortProbeResultDto};

use super::tunnel_registry::ActiveTunnelRegistry;

impl ActiveTunnelRegistry {
    pub fn probe_host_rules(
        &self,
        host_id: &str,
        rules: &[PortForwardRuleDto],
    ) -> Vec<PortProbeResultDto> {
        let mut results = Vec::new();

        for rule in rules.iter().filter(|r| r.is_enabled) {
            if rule.forward_type != "LOCAL" && rule.forward_type != "DYNAMIC" {
                continue;
            }

            if let Some(owner) =
                self.find_same_host_owner(&rule.bind_address, rule.bind_port, host_id)
            {
                results.push(PortProbeResultDto {
                    rule_id: rule.id.clone(),
                    bind_address: rule.bind_address.clone(),
                    bind_port: rule.bind_port,
                    status: "SHARED_WITH_ACTIVE_TAB".to_string(),
                    owner_tab_id: Some(owner.tab_id),
                    conflicting_pid: None,
                    conflicting_process_name: None,
                });
                continue;
            }

            let norm_addr = normalize_bind_addr(&rule.bind_address);
            let bind_target = format!("{norm_addr}:{}", rule.bind_port);
            let mut bind_attempt = TcpListener::bind(&bind_target);
            if bind_attempt.is_err() {
                for _ in 0..3 {
                    std::thread::sleep(std::time::Duration::from_millis(40));
                    bind_attempt = TcpListener::bind(&bind_target);
                    if bind_attempt.is_ok() {
                        break;
                    }
                }
            }

            match bind_attempt {
                Ok(listener) => {
                    drop(listener);
                    results.push(PortProbeResultDto {
                        rule_id: rule.id.clone(),
                        bind_address: rule.bind_address.clone(),
                        bind_port: rule.bind_port,
                        status: "AVAILABLE".to_string(),
                        owner_tab_id: None,
                        conflicting_pid: None,
                        conflicting_process_name: None,
                    });
                }
                Err(_) => {
                    let (pid, proc_name) = inspect_port_owner_process(rule.bind_port);
                    results.push(PortProbeResultDto {
                        rule_id: rule.id.clone(),
                        bind_address: rule.bind_address.clone(),
                        bind_port: rule.bind_port,
                        status: "CONFLICT_EXTERNAL".to_string(),
                        owner_tab_id: None,
                        conflicting_pid: pid,
                        conflicting_process_name: proc_name,
                    });
                }
            }
        }

        results
    }

    pub fn check_single_port(&self, bind_address: &str, bind_port: u16) -> PortProbeResultDto {
        if bind_port == 0 {
            return PortProbeResultDto {
                rule_id: String::new(),
                bind_address: bind_address.to_string(),
                bind_port,
                status: "INVALID_PORT".to_string(),
                owner_tab_id: None,
                conflicting_pid: None,
                conflicting_process_name: None,
            };
        }

        let norm_addr = match validate_and_normalize_bind_address(bind_address) {
            Ok(addr) => normalize_bind_addr(&addr).to_string(),
            Err(_) => {
                return PortProbeResultDto {
                    rule_id: String::new(),
                    bind_address: bind_address.to_string(),
                    bind_port,
                    status: "INVALID_ADDRESS".to_string(),
                    owner_tab_id: None,
                    conflicting_pid: None,
                    conflicting_process_name: None,
                };
            }
        };

        if let Some(owner) = self.find_owner(&norm_addr, bind_port) {
            return PortProbeResultDto {
                rule_id: owner.rule_id,
                bind_address: bind_address.to_string(),
                bind_port,
                status: "SHARED_WITH_ACTIVE_TAB".to_string(),
                owner_tab_id: Some(owner.tab_id),
                conflicting_pid: None,
                conflicting_process_name: None,
            };
        }

        let bind_target = format!("{norm_addr}:{bind_port}");
        match TcpListener::bind(&bind_target) {
            Ok(listener) => {
                drop(listener);
                PortProbeResultDto {
                    rule_id: String::new(),
                    bind_address: bind_address.to_string(),
                    bind_port,
                    status: "AVAILABLE".to_string(),
                    owner_tab_id: None,
                    conflicting_pid: None,
                    conflicting_process_name: None,
                }
            }
            Err(e) => {
                let (pid, proc_name) = inspect_port_owner_process(bind_port);
                let status = if pid.is_some() {
                    "CONFLICT_EXTERNAL"
                } else if e.kind() == std::io::ErrorKind::AddrNotAvailable {
                    "ADDR_NOT_AVAILABLE"
                } else if e.kind() == std::io::ErrorKind::PermissionDenied
                    && bind_port < PRIVILEGED_PORT_THRESHOLD
                {
                    "PERMISSION_DENIED"
                } else if e.kind() == std::io::ErrorKind::AddrInUse {
                    "CONFLICT_EXTERNAL"
                } else {
                    "BIND_FAILED"
                };

                PortProbeResultDto {
                    rule_id: String::new(),
                    bind_address: bind_address.to_string(),
                    bind_port,
                    status: status.to_string(),
                    owner_tab_id: None,
                    conflicting_pid: pid,
                    conflicting_process_name: proc_name,
                }
            }
        }
    }
}

pub fn inspect_port_owner_process(port: u16) -> (Option<u32>, Option<String>) {
    #[cfg(windows)]
    let netstat_bin = crate::infra::os::system32_binary("netstat.exe");
    #[cfg(not(windows))]
    let netstat_bin = std::path::PathBuf::from("netstat");

    let mut cmd = Command::new(netstat_bin);
    cmd.args(["-ano", "-p", "tcp"]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let Ok(output) = cmd.output() else {
        return (None, None);
    };

    let text = String::from_utf8_lossy(&output.stdout);
    let mut found_pid: Option<u32> = None;

    for line in text.lines() {
        if !line.contains("LISTENING") {
            continue;
        }
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() >= 5 {
            if let Some(port_str) = parts[1].rsplit(':').next() {
                if port_str.parse::<u16>() == Ok(port) {
                    if let Ok(pid) = parts[4].parse::<u32>() {
                        found_pid = Some(pid);
                        break;
                    }
                }
            }
        }
    }

    let Some(pid) = found_pid else {
        return (None, None);
    };
    (Some(pid), resolve_process_name(pid))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_single_port_states() {
        let registry = ActiveTunnelRegistry::new();
        assert_eq!(registry.check_single_port("127.0.0.1", 0).status, "INVALID_PORT");

        registry.register_tunnel("127.0.0.1", 19876, "tab-1", "host-1", "rule-1");
        let res = registry.check_single_port("127.0.0.1", 19876);
        assert_eq!(res.status, "SHARED_WITH_ACTIVE_TAB");
        assert_eq!(res.owner_tab_id, Some("tab-1".to_string()));
        assert_eq!(
            registry.check_single_port("localhost", 19876).status,
            "SHARED_WITH_ACTIVE_TAB"
        );

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind free port");
        let assigned_port = listener.local_addr().unwrap().port();
        assert_eq!(
            registry.check_single_port("127.0.0.1", assigned_port).status,
            "CONFLICT_EXTERNAL"
        );

        drop(listener);
        assert_eq!(
            registry.check_single_port("127.0.0.1", assigned_port).status,
            "AVAILABLE"
        );
    }
}
