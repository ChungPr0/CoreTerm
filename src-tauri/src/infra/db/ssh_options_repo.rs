use rusqlite::{params, Connection, OptionalExtension};

use crate::core::defaults::{
    DEFAULT_KEEPALIVE_COUNT_MAX, DEFAULT_KEEPALIVE_INTERVAL_SECS, DEFAULT_RECONNECT_INTERVAL_SECS,
    DEFAULT_STRICT_HOST_KEY, MAX_RECONNECT_INTERVAL_SECS, MIN_RECONNECT_INTERVAL_SECS,
};
use crate::core::error::CoreResult;
use crate::ipc::dto::{SshOptionsDto, UpdateSshOptionsFieldsDto};

pub fn default_for_host(host_id: &str) -> SshOptionsDto {
    SshOptionsDto {
        host_id: host_id.to_string(),
        server_alive_interval: DEFAULT_KEEPALIVE_INTERVAL_SECS,
        server_alive_count_max: DEFAULT_KEEPALIVE_COUNT_MAX,
        compression: false,
        strict_host_key_checking: DEFAULT_STRICT_HOST_KEY.to_string(),
        startup_command: None,
        forward_agent: false,
        auto_reconnect: false,
        reconnect_interval_sec: DEFAULT_RECONNECT_INTERVAL_SECS,
    }
}

pub fn merge_patch(base: SshOptionsDto, patch: UpdateSshOptionsFieldsDto) -> SshOptionsDto {
    let startup_command = match patch.startup_command {
        Some(s) => {
            let trimmed = s.trim().to_string();
            (!trimmed.is_empty()).then_some(trimmed)
        }
        None => base.startup_command,
    };

    SshOptionsDto {
        host_id: base.host_id,
        server_alive_interval: patch
            .server_alive_interval
            .unwrap_or(base.server_alive_interval),
        server_alive_count_max: patch
            .server_alive_count_max
            .unwrap_or(base.server_alive_count_max),
        compression: patch.compression.unwrap_or(base.compression),
        strict_host_key_checking: patch
            .strict_host_key_checking
            .unwrap_or(base.strict_host_key_checking),
        startup_command,
        forward_agent: patch.forward_agent.unwrap_or(base.forward_agent),
        auto_reconnect: patch.auto_reconnect.unwrap_or(base.auto_reconnect),
        reconnect_interval_sec: patch
            .reconnect_interval_sec
            .unwrap_or(base.reconnect_interval_sec)
            .clamp(MIN_RECONNECT_INTERVAL_SECS, MAX_RECONNECT_INTERVAL_SECS),
    }
}

pub fn get(conn: &Connection, host_id: &str) -> CoreResult<SshOptionsDto> {
    let opt = conn
        .query_row(
            r#"
            SELECT host_id, server_alive_interval, server_alive_count_max,
                   compression, strict_host_key_checking, startup_command,
                   forward_agent,
                   COALESCE(auto_reconnect, 0), COALESCE(reconnect_interval_sec, ?2)
            FROM ssh_options
            WHERE host_id = ?1
            "#,
            params![host_id, DEFAULT_RECONNECT_INTERVAL_SECS],
            |row| {
                let compression: i64 = row.get(3)?;
                let forward_agent: i64 = row.get(6)?;
                let auto_reconnect: i64 = row.get(7)?;
                Ok(SshOptionsDto {
                    host_id: row.get(0)?,
                    server_alive_interval: row.get(1)?,
                    server_alive_count_max: row.get(2)?,
                    compression: compression != 0,
                    strict_host_key_checking: row.get(4)?,
                    startup_command: row.get(5)?,
                    forward_agent: forward_agent != 0,
                    auto_reconnect: auto_reconnect != 0,
                    reconnect_interval_sec: row.get(8)?,
                })
            },
        )
        .optional()?;

    Ok(opt.unwrap_or_else(|| default_for_host(host_id)))
}

pub fn save(conn: &Connection, host_id: &str, opts: &SshOptionsDto) -> CoreResult<()> {
    conn.execute(
        r#"
        INSERT INTO ssh_options (
            host_id, server_alive_interval, server_alive_count_max,
            compression, strict_host_key_checking, startup_command,
            forward_agent, auto_reconnect, reconnect_interval_sec
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
        ON CONFLICT(host_id) DO UPDATE SET
            server_alive_interval = excluded.server_alive_interval,
            server_alive_count_max = excluded.server_alive_count_max,
            compression = excluded.compression,
            strict_host_key_checking = excluded.strict_host_key_checking,
            startup_command = excluded.startup_command,
            forward_agent = excluded.forward_agent,
            auto_reconnect = excluded.auto_reconnect,
            reconnect_interval_sec = excluded.reconnect_interval_sec,
            updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        "#,
        params![
            host_id,
            opts.server_alive_interval,
            opts.server_alive_count_max,
            i64::from(opts.compression),
            opts.strict_host_key_checking,
            opts.startup_command,
            i64::from(opts.forward_agent),
            i64::from(opts.auto_reconnect),
            opts.reconnect_interval_sec
                .clamp(MIN_RECONNECT_INTERVAL_SECS, MAX_RECONNECT_INTERVAL_SECS),
        ],
    )?;
    Ok(())
}

pub fn insert(
    conn: &Connection,
    host_id: &str,
    patch: UpdateSshOptionsFieldsDto,
) -> CoreResult<()> {
    let resolved = merge_patch(default_for_host(host_id), patch);
    save(conn, host_id, &resolved)
}

pub fn update(
    conn: &Connection,
    host_id: &str,
    patch: UpdateSshOptionsFieldsDto,
) -> CoreResult<()> {
    let cur = get(conn, host_id)?;
    let next = merge_patch(cur, patch);
    save(conn, host_id, &next)
}

pub fn set_auto_reconnect(
    conn: &Connection,
    host_id: &str,
    auto_reconnect: bool,
) -> CoreResult<()> {
    conn.execute(
        "UPDATE ssh_options SET auto_reconnect = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE host_id = ?1",
        params![host_id, i64::from(auto_reconnect)],
    )?;
    Ok(())
}
