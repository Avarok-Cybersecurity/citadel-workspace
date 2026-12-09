//! `[mailbox]` is required in kernel.toml, every key of it, and none may be 0 (PCND): a server
//! that guessed its mailbox's limits would decide, unasked, how long and how much it keeps for
//! members' offline devices.

use citadel_workspace_server_kernel::config::ServerConfig;
use citadel_workspace_server_kernel::kernel::mailbox::config::{resolve, MailboxConfig};

const FULL: &str = "[mailbox]\nmax_ttl_ms = 86400000\nmax_key_bytes = 4096\nmax_take = 64\n\
    device_items = 1000\ndevice_bytes = 8388608\ntotal_items = 100000\ntotal_bytes = 67108864\n";

fn parsed(toml: &str) -> Option<MailboxConfig> {
    #[derive(serde::Deserialize)]
    struct Only {
        mailbox: Option<MailboxConfig>,
    }
    toml::from_str::<Only>(toml).expect("parses").mailbox
}

#[test]
fn a_server_without_its_mailbox_table_does_not_start() {
    let refused = resolve(None).expect_err("no [mailbox]");
    assert!(
        refused.to_string().contains("[mailbox] must be set"),
        "{refused}"
    );
}

#[test]
fn every_key_is_required_and_none_may_be_zero() {
    let full = parsed(FULL).expect("a full table");
    let limits = resolve(Some(&full)).expect("all set");
    assert_eq!((limits.max_ttl_ms, limits.max_take), (86_400_000, 64));
    assert_eq!(limits.quota.total_bytes, 64 << 20);
    for key in ["max_ttl_ms", "device_items", "total_bytes"] {
        let without: String = FULL
            .lines()
            .filter(|l| !l.starts_with(key))
            .map(|l| format!("{l}\n"))
            .collect();
        #[derive(serde::Deserialize)]
        struct Only {
            #[allow(dead_code)]
            mailbox: Option<MailboxConfig>,
        }
        assert!(
            toml::from_str::<Only>(&without).is_err(),
            "{key} missing must not parse"
        );
        let zero = FULL.replace(&format!("{key} = "), &format!("{key} = 0 # "));
        let refused = resolve(parsed(&zero).as_ref()).expect_err("zero");
        assert!(refused.to_string().contains(key), "{refused}");
    }
}

#[test]
fn the_shipped_kernel_toml_states_its_mailbox() {
    let shipped = include_str!("../../docker/workspace-server/kernel.toml");
    let config: ServerConfig = toml::from_str(shipped).expect("the shipped kernel.toml parses");
    resolve(config.mailbox.as_ref()).expect("the shipped server has its mailbox");
}
