use std::collections::HashSet;
use std::sync::Arc;

use dashmap::DashMap;

use crate::core::net_rules::normalize_bind_addr;
use crate::ipc::dto::{PortForwardRuleDto, PortForwardStatusDto};

#[derive(Debug, Clone)]
pub struct ActiveTunnelOwner {
    pub tab_id: String,
    pub host_id: String,
    pub rule_id: String,
}

#[derive(Clone, Default)]
pub struct ActiveTunnelRegistry {
    tunnels: Arc<DashMap<(String, u16), ActiveTunnelOwner>>,
}

impl ActiveTunnelRegistry {
    pub fn new() -> Self {
        Self {
            tunnels: Arc::new(DashMap::new()),
        }
    }

    pub fn register_tunnel(
        &self,
        bind_address: &str,
        bind_port: u16,
        tab_id: &str,
        host_id: &str,
        rule_id: &str,
    ) {
        let key = (normalize_bind_addr(bind_address).to_string(), bind_port);
        self.tunnels.insert(
            key,
            ActiveTunnelOwner {
                tab_id: tab_id.to_string(),
                host_id: host_id.to_string(),
                rule_id: rule_id.to_string(),
            },
        );
    }

    pub fn release_tab_tunnels(&self, tab_id: &str) {
        self.tunnels.retain(|_, owner| owner.tab_id != tab_id);
    }

    pub fn find_owner(&self, normalized_addr: &str, bind_port: u16) -> Option<ActiveTunnelOwner> {
        self.tunnels
            .get(&(normalized_addr.to_string(), bind_port))
            .map(|e| e.value().clone())
            .or_else(|| {
                self.tunnels
                    .get(&("0.0.0.0".to_string(), bind_port))
                    .map(|e| e.value().clone())
            })
    }

    pub fn find_same_host_owner(
        &self,
        bind_address: &str,
        bind_port: u16,
        host_id: &str,
    ) -> Option<ActiveTunnelOwner> {
        let key = (normalize_bind_addr(bind_address).to_string(), bind_port);
        self.tunnels
            .get(&key)
            .filter(|entry| entry.host_id == host_id)
            .map(|entry| entry.value().clone())
    }

    pub fn shared_rule_ids_for_host(
        &self,
        host_id: &str,
        rules: &[PortForwardRuleDto],
    ) -> HashSet<String> {
        let mut shared = HashSet::new();
        for r in rules.iter().filter(|r| r.is_enabled) {
            if (r.forward_type == "LOCAL" || r.forward_type == "DYNAMIC")
                && self
                    .find_same_host_owner(&r.bind_address, r.bind_port, host_id)
                    .is_some()
            {
                shared.insert(r.id.clone());
            }
        }
        shared
    }

    pub fn build_session_forward_statuses(
        &self,
        tab_id: &str,
        host_id: &str,
        rules: &[PortForwardRuleDto],
        skipped_rule_ids: &HashSet<String>,
    ) -> Vec<PortForwardStatusDto> {
        let mut statuses = Vec::new();
        for pf in rules.iter().filter(|r| r.is_enabled) {
            if pf.forward_type == "LOCAL" || pf.forward_type == "DYNAMIC" {
                if let Some(owner) =
                    self.find_same_host_owner(&pf.bind_address, pf.bind_port, host_id)
                {
                    if owner.tab_id != tab_id {
                        statuses.push(PortForwardStatusDto {
                            rule_id: pf.id.clone(),
                            bind_address: pf.bind_address.clone(),
                            bind_port: pf.bind_port,
                            forward_type: pf.forward_type.clone(),
                            status: "SHARED_WITH_ACTIVE_TAB".to_string(),
                            owner_tab_id: Some(owner.tab_id),
                        });
                        continue;
                    }
                }

                if skipped_rule_ids.contains(&pf.id) {
                    statuses.push(PortForwardStatusDto {
                        rule_id: pf.id.clone(),
                        bind_address: pf.bind_address.clone(),
                        bind_port: pf.bind_port,
                        forward_type: pf.forward_type.clone(),
                        status: "SKIPPED_CONFLICT".to_string(),
                        owner_tab_id: None,
                    });
                    continue;
                }

                self.register_tunnel(&pf.bind_address, pf.bind_port, tab_id, host_id, &pf.id);
            }

            statuses.push(PortForwardStatusDto {
                rule_id: pf.id.clone(),
                bind_address: pf.bind_address.clone(),
                bind_port: pf.bind_port,
                forward_type: pf.forward_type.clone(),
                status: "ACTIVE".to_string(),
                owner_tab_id: Some(tab_id.to_string()),
            });
        }
        statuses
    }
}
