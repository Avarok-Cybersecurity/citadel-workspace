//! The production server's `kernel.toml` for a test: the shipped tables and the test's own
//! choices, one text whether the server runs in the test's process or as its own.

use crate::production_server::{
    test_path_policy_toml, test_stun_servers_toml, TEST_ADVERTISE_TOML,
};
use std::net::SocketAddr;

/// The whole config of a server on `addr`, `tail` (its `[sign_in]` included) and `identity`
/// (an `[identity]` section) added. The shipped `[documents]` limits go after `tail`: a table
/// takes every key after it.
pub fn server_config_toml(addr: SocketAddr, tail: &str, identity: &str) -> String {
    server_config_toml_on(addr, "backend = \"in-memory\"", tail, identity)
}

/// [`server_config_toml`] over `backend` (its `backend` key, and `data_dir` if it needs one).
pub fn server_config_toml_on(
    addr: SocketAddr,
    backend: &str,
    tail: &str,
    identity: &str,
) -> String {
    format!(
        "bind_addr = \"{addr}\"\n{backend}\nworkspace_master_password = \"a-test-master-password\"\nrequire_platform_terms = false\nsecure_links_per_member = 5\nsecure_links_pool = 0\nchat_documents_limit = 0\nchat_attachment_max_bytes = 0\nchat_attachment_max_files_per_node = 0\n{}\n{tail}\n{}\n{}\n{}\n{}\n{}\n{}\n{}",
        test_stun_servers_toml(),
        shipped_mailbox_toml(),
        shipped_ended_pairs_toml(),
        shipped_wake_toml(),
        crate::documents_test_utils::shipped_documents_section(),
        test_path_policy_toml(),
        TEST_ADVERTISE_TOML,
        identity
    )
}

/// The shipped kernel.toml's `[mailbox]` table, alone, as TOML.
pub fn shipped_mailbox_toml() -> String {
    shipped_table_toml("mailbox")
}

/// The shipped kernel.toml's `[ended_pairs]` table, alone, as TOML: the server refuses to start
/// without one.
pub fn shipped_ended_pairs_toml() -> String {
    shipped_table_toml("ended_pairs")
}

/// The shipped kernel.toml's `[wake]` table, alone, as TOML: the server refuses to start without
/// one.
pub fn shipped_wake_toml() -> String {
    shipped_table_toml("wake")
}

fn shipped_table_toml(table: &str) -> String {
    let shipped: toml::Value = toml::from_str(include_str!(
        "../../../../docker/workspace-server/kernel.toml"
    ))
    .expect("the shipped kernel.toml parses");
    let mut only = toml::map::Map::new();
    only.insert(table.into(), shipped[table].clone());
    toml::to_string(&toml::Value::Table(only))
        .unwrap_or_else(|e| panic!("[{table}] serialises: {e}"))
}
