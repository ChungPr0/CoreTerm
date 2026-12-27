use std::collections::HashSet;

use rusqlite::{params, Connection};
use uuid::Uuid;

use crate::core::error::{CoreError, CoreResult};
use crate::core::net_rules::{
    normalize_forward_targets, port_forwards_conflict, validate_and_normalize_bind_address,
};
use crate::ipc::dto::{
    DeleteResultDto, PortForwardRuleDto, PortForwardToggleResultDto, SavePortForwardDto,
    UpsertPortForwardRequestDto,
};

pub fn list_by_host(conn: &Connection, host_id: &str) -> CoreResult<Vec<PortForwardRuleDto>> {
    let mut stmt = conn.prepare(
        r#"
        SELECT id, host_id, label, forward_type, bind_address,
               bind_port, target_host, target_port, is_enabled
        FROM port_forwards
        WHERE host_id = ?1
        ORDER BY created_at ASC
        "#,
    )?;

    let rows = stmt.query_map(params![host_id], |row| {
        let is_enabled: i64 = row.get(8)?;
        Ok(PortForwardRuleDto {
            id: row.get(0)?,
            host_id: row.get(1)?,
            label: row.get(2)?,
            forward_type: row.get(3)?,
            bind_address: row.get(4)?,
            bind_port: row.get(5)?,
            target_host: row.get(6)?,
            target_port: row.get(7)?,
            is_enabled: is_enabled != 0,
        })
    })?;

    let mut rules = Vec::new();
    for r in rows {
        rules.push(r?);
    }
    Ok(rules)
}

pub fn list_all_with_host(
    conn: &Connection,
) -> CoreResult<Vec<(String, String, PortForwardRuleDto)>> {
    let mut stmt = conn.prepare(
        r#"
        SELECT pf.id, pf.host_id, h.alias, pf.label, pf.forward_type,
               pf.bind_address, pf.bind_port, pf.target_host, pf.target_port, pf.is_enabled
        FROM port_forwards pf
        JOIN host_profiles h ON h.id = pf.host_id
        ORDER BY h.group_name ASC, h.alias ASC, pf.created_at ASC
        "#,
    )?;

    let rows = stmt.query_map([], |row| {
        let host_id: String = row.get(1)?;
        let host_alias: String = row.get(2)?;
        let is_enabled: i64 = row.get(9)?;
        let rule = PortForwardRuleDto {
            id: row.get(0)?,
            host_id: host_id.clone(),
            label: row.get(3)?,
            forward_type: row.get(4)?,
            bind_address: row.get(5)?,
            bind_port: row.get(6)?,
            target_host: row.get(7)?,
            target_port: row.get(8)?,
            is_enabled: is_enabled != 0,
        };
        Ok((host_id, host_alias, rule))
    })?;

    let mut items = Vec::new();
    for r in rows {
        items.push(r?);
    }
    Ok(items)
}

fn write_rule_row(conn: &Connection, rule: &PortForwardRuleDto) -> CoreResult<()> {
    conn.execute(
        r#"
        INSERT INTO port_forwards (
            id, host_id, label, forward_type, bind_address,
            bind_port, target_host, target_port, is_enabled
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
        ON CONFLICT(id) DO UPDATE SET
            label = excluded.label,
            forward_type = excluded.forward_type,
            bind_address = excluded.bind_address,
            bind_port = excluded.bind_port,
            target_host = excluded.target_host,
            target_port = excluded.target_port,
            is_enabled = excluded.is_enabled
        "#,
        params![
            rule.id,
            rule.host_id,
            rule.label,
            rule.forward_type,
            rule.bind_address,
            rule.bind_port,
            rule.target_host,
            rule.target_port,
            i64::from(rule.is_enabled),
        ],
    )?;
    Ok(())
}

fn prepare_rule_dto(host_id: &str, r: SavePortForwardDto) -> CoreResult<PortForwardRuleDto> {
    if r.bind_port == 0 {
        return Err(CoreError::Validation(
            "Bind port must be between 1 and 65535".to_string(),
        ));
    }
    let rule_id = r
        .id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let bind_address = validate_and_normalize_bind_address(&r.bind_address)?;
    let (target_host, target_port) =
        normalize_forward_targets(&r.forward_type, r.target_host, r.target_port)?;

    Ok(PortForwardRuleDto {
        id: rule_id,
        host_id: host_id.to_string(),
        label: r.label,
        forward_type: r.forward_type,
        bind_address,
        bind_port: r.bind_port,
        target_host,
        target_port,
        is_enabled: r.is_enabled,
    })
}

pub fn upsert(
    conn: &Connection,
    req: UpsertPortForwardRequestDto,
) -> CoreResult<PortForwardRuleDto> {
    let prepared = prepare_rule_dto(
        &req.host_id,
        SavePortForwardDto {
            id: req.id,
            label: req.label,
            forward_type: req.forward_type,
            bind_address: req.bind_address,
            bind_port: req.bind_port,
            target_host: req.target_host,
            target_port: req.target_port,
            is_enabled: req.is_enabled,
        },
    )?;

    if prepared.is_enabled {
        for other in list_by_host(conn, &prepared.host_id)? {
            if other.id == prepared.id || !other.is_enabled {
                continue;
            }
            if let Some(side) = port_forwards_conflict(
                &prepared.forward_type,
                &prepared.bind_address,
                prepared.bind_port,
                &other.forward_type,
                &other.bind_address,
                other.bind_port,
            ) {
                return Err(CoreError::Validation(format!(
                    "Duplicate {side} listening port {} between rules '{}' and '{}'",
                    prepared.bind_port, prepared.label, other.label
                )));
            }
        }
    }

    write_rule_row(conn, &prepared)?;
    Ok(prepared)
}

pub fn replace_for_host(
    conn: &Connection,
    host_id: &str,
    rules: &[SavePortForwardDto],
) -> CoreResult<()> {
    let mut prepared = Vec::with_capacity(rules.len());
    for r in rules {
        prepared.push(prepare_rule_dto(host_id, r.clone())?);
    }

    let enabled: Vec<&PortForwardRuleDto> = prepared.iter().filter(|r| r.is_enabled).collect();
    for i in 0..enabled.len() {
        for j in (i + 1)..enabled.len() {
            let a = enabled[i];
            let b = enabled[j];
            if let Some(side) = port_forwards_conflict(
                &a.forward_type,
                &a.bind_address,
                a.bind_port,
                &b.forward_type,
                &b.bind_address,
                b.bind_port,
            ) {
                return Err(CoreError::Validation(format!(
                    "Duplicate {side} listening port {} between rules '{}' and '{}'",
                    a.bind_port, a.label, b.label
                )));
            }
        }
    }

    let keep_ids: HashSet<&str> = prepared.iter().map(|r| r.id.as_str()).collect();
    for existing in list_by_host(conn, host_id)? {
        if !keep_ids.contains(existing.id.as_str()) {
            conn.execute("DELETE FROM port_forwards WHERE id = ?1", params![existing.id])?;
        }
    }

    for rule in &prepared {
        write_rule_row(conn, rule)?;
    }

    Ok(())
}

pub fn toggle(
    conn: &Connection,
    rule_id: &str,
    is_enabled: bool,
) -> CoreResult<PortForwardToggleResultDto> {
    let affected = conn.execute(
        "UPDATE port_forwards SET is_enabled = ?2 WHERE id = ?1",
        params![rule_id, i64::from(is_enabled)],
    )?;
    if affected == 0 {
        return Err(CoreError::NotFound(format!(
            "Port forward rule not found: {rule_id}"
        )));
    }
    Ok(PortForwardToggleResultDto {
        rule_id: rule_id.to_string(),
        is_enabled,
    })
}

pub fn delete(conn: &Connection, rule_id: &str) -> CoreResult<DeleteResultDto> {
    let affected = conn.execute("DELETE FROM port_forwards WHERE id = ?1", params![rule_id])?;
    Ok(DeleteResultDto {
        deleted: affected > 0,
    })
}
