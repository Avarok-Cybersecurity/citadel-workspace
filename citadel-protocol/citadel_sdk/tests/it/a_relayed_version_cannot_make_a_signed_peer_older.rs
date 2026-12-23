#![cfg(not(target_family = "wasm"))]
//! The protocol version a key-exchange stage announces travels beside the stage, where the server
//! relaying it could rewrite it; every gate a pair runs reads it, the QUIC certificate binding
//! among them. A signed stage covers its sender's version, so a server that relays any other version
//! is refused, and the pair never runs on terms its peer did not sign. Since the oldest admitted
//! version is the current one (`OLDEST_PEER_PROTOCOL_VERSION`, the post-quantum transport), a
//! relayed older version is refused by that floor first; the rewrite here is to the next patch,
//! which the floor admits, so it is the signature that refuses it.
//!
//! Over a real server, with real ML-DSA-65 keys; the rewrite is the server's own relay, through a
//! test hook. Ordering is by barriers and events, never by sleeps.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::dials::{channel_from, offer_put_to_kernel, settings};
    use crate::group::{register_connect_and_befriend, Events, GroupTestKernel};
    use crate::kex_identity::{Key, Store};
    use citadel_io::tokio;
    use citadel_proto::constants::PROTOCOL_VERSION;
    use citadel_proto::test_hooks::kex::rewrite_relayed_kex_version;
    use citadel_sdk::prefabs::server::empty::EmptyKernel;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::{
        localhost_max_security_level, server_test_node, wait_for_peers, TestBarrier,
    };
    use embedded_semver::prelude::*;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    /// A version the floor admits that is not this node's: the next patch of this release.
    fn relayed() -> (u8, u8, u8) {
        let current = Semver::from_u32(*PROTOCOL_VERSION).expect("this node's version");
        (
            current.major as u8,
            current.minor as u8,
            current.patch as u8 + 1,
        )
    }

    /// Which stage the server rewrites to `relayed()`, if any. The dialler (`a_…`) sends Stage0 and
    /// Stage2, and reads Stage1.
    #[derive(Clone, Copy, Debug, PartialEq)]
    enum Rewrite {
        /// The control: nothing is rewritten.
        Nothing,
        /// The dialler's signed Stage0, as the dialled end reads it.
        Stage0,
        /// The dialled end's signed Stage1, as the dialler reads it.
        Stage1,
        /// The dialler's Stage2, which is not signed.
        Stage2,
    }

    impl Rewrite {
        /// The stage, and whether the dialler is the end that reads it.
        fn read(self) -> Option<(u8, bool)> {
            match self {
                Rewrite::Nothing => None,
                Rewrite::Stage0 => Some((0, false)),
                Rewrite::Stage1 => Some((1, true)),
                Rewrite::Stage2 => Some((2, false)),
            }
        }

        fn refused(self) -> bool {
            matches!(self, Rewrite::Stage0 | Rewrite::Stage1)
        }
    }

    /// One end: `a_…` dials, `b_…` accepts. Returns the version its channel holds the peer at.
    async fn one_end(
        rewrite: Rewrite,
        remote: NodeRemote<StackedRatchet>,
        mut events: Events,
        addr: std::net::SocketAddr,
        me: String,
        peer: String,
    ) -> Result<Option<u32>, NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        let is_a = me.starts_with("a_");
        if let Some((stage, dialler_reads)) = rewrite.read() {
            if dialler_reads == is_a {
                rewrite_relayed_kex_version(conn.cid, stage, relayed());
            }
        }
        let dial = || {
            target.connect_to_peer_custom(
                settings(SecurityLevel::Standard),
                UdpMode::Disabled,
                None,
            )
        };
        wait_for_peers().await;
        let version = if rewrite.refused() {
            if is_a {
                let refused = dial().await.expect_err("the exchange is refused");
                assert!(
                    refused.to_string().contains("protocol version"),
                    "refused as: {refused}"
                );
            } else {
                let offer = offer_put_to_kernel(&mut events).await;
                citadel_sdk::responses::peer_connect(offer, true, &remote, None).await?;
            }
            None
        } else {
            let channel = if is_a {
                channel_from(Some(dial()), &mut events).await
            } else {
                let offer = offer_put_to_kernel(&mut events).await;
                citadel_sdk::responses::peer_connect(offer, true, &remote, None).await?;
                channel_from(None::<std::future::Pending<_>>, &mut events).await
            };
            channel.peer_protocol_version()
        };
        wait_for_peers().await;
        conn.shutdown_kernel().await?;
        Ok(version)
    }

    async fn run(rewrite: Rewrite) -> [Option<u32>; 2] {
        citadel_logging::setup_log();
        TestBarrier::setup(2);
        let (server, addr) = server_test_node(EmptyKernel::<StackedRatchet>::default(), |_| {});
        let tag = uuid::Uuid::new_v4().to_string()[..8].to_string();
        let (a, b) = (format!("a_{tag}"), format!("b_{tag}"));
        let seen = Arc::new(Mutex::new([None, None]));
        let node = |me: String, peer: String, key: Key, at: usize| {
            let port: P2pKexIdentities = Arc::new(Store::new(key));
            let seen = seen.clone();
            citadel_sdk::test_common::node_builder()
                .with_link_manager(LinkManagerMode::Legacy)
                .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
                .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
                .with_max_security_level(localhost_max_security_level())
                .with_p2p_kex_identity(port)
                .build(GroupTestKernel::new(move |remote, events| async move {
                    let version = one_end(rewrite, remote, events, addr, me, peer).await?;
                    seen.lock().unwrap()[at] = version;
                    Ok(())
                }))
                .unwrap()
        };
        let clients = futures::future::try_join(
            node(a, b.clone(), Key::new(1), 0),
            node(b, format!("a_{tag}"), Key::new(2), 1),
        );
        let outcome = citadel_io::time::runnable_timeout(Duration::from_secs(150), async move {
            tokio::select! {
                res = server => Err(NetworkError::msg(format!("server ended: {:?}", res.map(|_| ())))),
                res = clients => res.map(|_| ()),
            }
        })
        .await
        .expect("test timed out");
        outcome.unwrap_or_else(|err| panic!("{rewrite:?}: {err}"));
        let seen = *seen.lock().unwrap();
        seen
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn an_unaltered_pair_holds_each_other_at_the_current_version() {
        let current = Some(*PROTOCOL_VERSION);
        assert_eq!(run(Rewrite::Nothing).await, [current, current]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_dialler_relayed_as_another_version_is_refused_by_the_dialled_end() {
        assert_eq!(run(Rewrite::Stage0).await, [None, None]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_dialled_end_relayed_as_another_version_is_refused_by_the_dialler() {
        assert_eq!(run(Rewrite::Stage1).await, [None, None]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn the_unsigned_last_stage_cannot_change_the_dialler_version() {
        let current = Some(*PROTOCOL_VERSION);
        assert_eq!(run(Rewrite::Stage2).await, [current, current]);
    }
}
