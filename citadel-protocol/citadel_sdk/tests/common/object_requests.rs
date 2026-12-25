//! An account's requests about one stored object, honest and in another account's name.

use citadel_crypt::scramble::streaming_crypt_scrambler::BytesSource;
use citadel_io::tokio;
use citadel_proto::test_hooks::claim::{self, Claim};
use citadel_sdk::prelude::*;
use citadel_sdk::test_common::localhost_revfs_keys;
use std::future::Future;
use std::time::Duration;

pub const PATH: &str = "/shared/name.bin";
/// A hang guard: each step completes in well under a second on localhost.
pub const STEP_WITHIN: Duration = Duration::from_secs(30);
/// A request in another's name is dropped without an answer. Nothing is concluded from the
/// silence: what counts is what the other account reads afterwards.
const UNANSWERED_AFTER: Duration = Duration::from_secs(3);

pub fn object(of: u8) -> Vec<u8> {
    vec![of; 200 * 1024]
}

pub async fn within<T>(
    what: &str,
    step: impl Future<Output = Result<T, NetworkError>>,
) -> Result<T, NetworkError> {
    tokio::time::timeout(STEP_WITHIN, step)
        .await
        .map_err(|_| NetworkError::msg(format!("{what} hung")))?
        .map_err(|err| NetworkError::msg(format!("{what}: {}", err.into_string())))
}

pub async fn store<R: Ratchet>(
    remote: &impl TargetLockedRemote<R>,
    bytes: Vec<u8>,
) -> Result<(), NetworkError> {
    citadel_sdk::fs::write(remote, BytesSource::from(bytes), PATH).await
}

pub async fn read<R: Ratchet>(
    remote: &impl TargetLockedRemote<R>,
) -> Result<Vec<u8>, NetworkError> {
    let pulled = citadel_sdk::fs::read(remote, PATH).await?;
    std::fs::read(pulled).map_err(|err| NetworkError::msg(err.to_string()))
}

pub async fn delete<R: Ratchet>(remote: &impl TargetLockedRemote<R>) -> Result<(), NetworkError> {
    citadel_sdk::fs::delete(remote, PATH).await
}

/// Everything `me` asks for in `other`'s name.
pub async fn ask_as<R: Ratchet>(remote: &impl TargetLockedRemote<R>, me: u64, other: u64) {
    let account = other;
    for claim in [
        Claim::Object { account },
        Claim::Connection { account },
        Claim::ToItself { account },
    ] {
        claim::set(me, Some(claim));
        let stored = tokio::time::timeout(UNANSWERED_AFTER, store(remote, object(2))).await;
        let pulled = tokio::time::timeout(UNANSWERED_AFTER, read(remote)).await;
        let deleted = tokio::time::timeout(UNANSWERED_AFTER, delete(remote)).await;
        let answered = pulled.as_ref().map(|read| read.as_ref().map(|_| ()));
        log::info!(target: "citadel", "{claim:?}: store {stored:?}, read {answered:?}, delete {deleted:?}");
        // That `other`'s object arrives at all is the failure, sealed or not. It is sealed under
        // `other`'s key, so an error to open it shows that it arrived.
        let sent = match &pulled {
            Ok(Ok(_)) => true,
            Ok(Err(err)) => err.to_string().contains("another account's key"),
            Err(_) => false,
        };
        assert!(!sent, "{claim:?}: read");
        assert!(!matches!(deleted, Ok(Ok(()))), "{claim:?}: deleted");
    }
    claim::set(me, None);
}

pub fn client_builder() -> NodeBuilder<StackedRatchet> {
    let mut builder = citadel_sdk::test_common::node_builder();
    let _ = builder
        .with_link_manager(citadel_sdk::test_common::link_mode())
        .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
        .with_direct_path(DirectPathPolicy::CONSERVATIVE)
        .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
        .with_revfs_key_source(localhost_revfs_keys());
    builder
}
