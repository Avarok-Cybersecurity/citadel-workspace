//! A native server reads whether it advertises its listener addresses from `kernel.toml`'s
//! `[advertise]` and will not start without it, nor with advertising on and no address named:
//! a default would decide for the operator what their clients are told.

use citadel_workspace_server_kernel::config::ServerConfig;
use citadel_workspace_server_kernel::run_server_with_base_path;
use common::documents_test_utils::shipped_documents_section;
use common::production_server::{
    shipped_ended_pairs_toml, shipped_mailbox_toml, shipped_wake_toml, sign_in_dir,
    sign_in_without_admission, test_identity_toml, test_path_policy_toml, test_stun_servers_toml,
};

/// Every other required section present, then `advertise`.
fn config_with(advertise: &str) -> ServerConfig {
    let dir = sign_in_dir();
    toml::from_str(&format!(
        "bind_addr = \"127.0.0.1:0\"\nbackend = \"in-memory\"\nworkspace_master_password = \"a-test-master-password\"\n\
         require_platform_terms = false\nsecure_links_per_member = 5\nsecure_links_pool = 0\nchat_documents_limit = 0\nchat_attachment_max_bytes = 0\nchat_attachment_max_files_per_node = 0\n\
         {}\n{}\n{}\n{}\n{}\n{}\n{}\n{}\n{advertise}",
        test_stun_servers_toml(),
        sign_in_without_admission(&dir),
        shipped_mailbox_toml(),
        shipped_ended_pairs_toml(),
        shipped_wake_toml(),
        shipped_documents_section(),
        test_path_policy_toml(),
        test_identity_toml(&dir),
    ))
    .expect("config")
}

async fn refusal(config: ServerConfig) -> String {
    let refused = tokio::time::timeout(
        std::time::Duration::from_secs(30),
        run_server_with_base_path(config, None),
    )
    .await
    .expect("refuses at once rather than serving");
    format!("{:?}", refused.expect_err("the server started"))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn startup_fails_without_it() {
    let error = refusal(config_with("")).await;
    assert!(error.contains("[advertise] must be set"), "{error}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn startup_fails_when_it_is_on_and_names_no_address() {
    let error = refusal(config_with("[advertise]\nenabled = true")).await;
    assert!(error.contains("names no addresses"), "{error}");
}
