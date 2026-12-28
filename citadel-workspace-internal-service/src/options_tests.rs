use super::Options;
use clap::{CommandFactory, Parser};

#[test]
fn the_definition_is_well_formed() {
    Options::command().debug_assert();
}

// The release gates compare this line with the tag (scripts/release-version.sh).
#[test]
fn the_version_line_is_name_then_cargo_version() {
    let line = Options::command().render_version();
    assert_eq!(
        line.trim_end(),
        format!("citadel-agent {}", env!("CARGO_PKG_VERSION"))
    );
}

#[test]
fn every_flag_keeps_its_spelling() {
    let options = Options::try_parse_from([
        "citadel-agent",
        "-b",
        "127.0.0.1:40123",
        "-d",
        "true",
        "--backend",
        "filesystem",
        "--data-dir",
        "/d",
        "--allowed-origins",
        "*",
        "--stun-servers",
        "a:1,b:2,c:3",
        "--no-tls",
        "--check-launch",
        "--start-fresh-from",
        "/old",
        "--identity-unlock-idle-secs",
        "60",
        "--direct-path",
        "probe_interval_ms=1,probe_timeout_ms=2,ack_timeout_ms=3",
        "--tenant-host-suffix",
        ".staging.avarok.net",
        "--connection-owner",
        "any-user",
    ])
    .unwrap();
    assert_eq!(options.bind, "127.0.0.1:40123".parse().unwrap());
    assert_eq!(options.dangerous, Some(true));
    assert_eq!(options.backend.as_deref(), Some("filesystem"));
    assert_eq!(options.data_dir.as_deref(), Some("/d"));
    assert_eq!(options.allowed_origins.as_deref(), Some("*"));
    assert_eq!(options.stun_servers.as_deref(), Some("a:1,b:2,c:3"));
    assert_eq!(
        options.direct_path.as_deref(),
        Some("probe_interval_ms=1,probe_timeout_ms=2,ack_timeout_ms=3")
    );
    assert!(options.no_tls);
    assert!(options.check_launch);
    assert_eq!(options.start_fresh_from.as_deref(), Some("/old".as_ref()));
    assert_eq!(options.identity_unlock_idle_secs.as_deref(), Some("60"));
    assert_eq!(
        options.tenant_host_suffix.as_deref(),
        Some(".staging.avarok.net")
    );
    assert_eq!(options.connection_owner.as_deref(), Some("any-user"));
}

// Every package starts the agent without the flag, so what an absent one means is what ships.
#[test]
fn an_agent_told_nothing_takes_its_own_users_connections() {
    use citadel_internal_service::local_owner::ConnectionOwner;
    let options = Options::try_parse_from(["citadel-agent", "-b", "127.0.0.1:40123"]).unwrap();
    assert_eq!(options.connection_owner, None);
    assert_eq!(options.connection_owner(), Ok(ConnectionOwner::SameUser));
}

#[test]
fn bind_is_required() {
    assert!(Options::try_parse_from(["citadel-agent"]).is_err());
}
