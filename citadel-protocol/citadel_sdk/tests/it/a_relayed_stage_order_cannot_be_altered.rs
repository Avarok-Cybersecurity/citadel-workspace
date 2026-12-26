#![cfg(not(target_family = "wasm"))]
//! Each end's signed key-exchange stage asks for a stage order per traffic class (protocol
//! 0.12.14): both classes Direct first by the owner's ranking of 2026-12-18. The request sits in
//! the transfer the stage's signature covers, so a server that alters it in relay is refused, and
//! an unaltered pair agrees the same orders on both ends. A pair whose stages are not signed
//! agrees none, on both ends, and keeps the plan's order.
//!
//! Over a real server, with real ML-DSA-65 keys; the alteration is the server's own relay, through
//! a test hook. Ordering is by barriers and events, never by sleeps.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::dials::{channel_from, offer_put_to_kernel, settings};
    use crate::group::{register_connect_and_befriend, Events, GroupTestKernel};
    use crate::kex_identity::{Key, Store};
    use citadel_io::tokio;
    use citadel_proto::test_hooks::kex::alter_relayed_kex_order;
    use citadel_sdk::prefabs::server::empty::EmptyKernel;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::{
        localhost_max_security_level, server_test_node, wait_for_peers, TestBarrier,
    };
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    /// Which signed stage the server alters, as read by the end it is relayed to. The dialler
    /// (`a_…`) sends Stage0 and reads Stage1.
    #[derive(Clone, Copy, Debug, PartialEq)]
    enum Alter {
        Nothing,
        Stage0,
        Stage1,
    }

    /// The default ranking's orders (PathRanking::DEFAULT, 2026-12-18: media Direct first too).
    /// The refusals below hold whatever the value: they come from the signature, not the order.
    const OWNER: StageOrders = StageOrders {
        reliable: StageOrder::DirectFirst,
        unreliable: StageOrder::DirectFirst,
    };

    /// One end: `a_…` dials, `b_…` accepts. The orders its channel's path agreed, or `None` when
    /// the exchange was refused (`Err` text kept for the assertion).
    async fn one_end(
        alter: Alter,
        remote: NodeRemote<StackedRatchet>,
        mut events: Events,
        addr: std::net::SocketAddr,
        me: String,
        peer: String,
    ) -> Result<Result<Option<StageOrders>, String>, NetworkError> {
        let conn = register_connect_and_befriend(&remote, addr, &me, &peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        let is_a = me.starts_with("a_");
        match (alter, is_a) {
            (Alter::Stage0, false) => alter_relayed_kex_order(conn.cid, 0),
            (Alter::Stage1, true) => alter_relayed_kex_order(conn.cid, 1),
            _ => {}
        }
        let dial = || {
            target.connect_to_peer_custom(
                settings(SecurityLevel::Standard),
                UdpMode::Disabled,
                None,
            )
        };
        wait_for_peers().await;
        let seen = if alter != Alter::Nothing {
            if is_a {
                Err(dial()
                    .await
                    .expect_err("the exchange is refused")
                    .to_string())
            } else {
                let offer = offer_put_to_kernel(&mut events).await;
                citadel_sdk::responses::peer_connect(offer, true, &remote, None).await?;
                Err(String::new())
            }
        } else {
            let channel = if is_a {
                channel_from(Some(dial()), &mut events).await
            } else {
                let offer = offer_put_to_kernel(&mut events).await;
                citadel_sdk::responses::peer_connect(offer, true, &remote, None).await?;
                channel_from(None::<std::future::Pending<_>>, &mut events).await
            };
            Ok(channel.p2p_path_cell().stage_orders())
        };
        wait_for_peers().await;
        conn.shutdown_kernel().await?;
        Ok(seen)
    }

    type Seen = [Option<Result<Option<StageOrders>, String>>; 2];

    async fn run(alter: Alter, signed: bool) -> Seen {
        citadel_logging::setup_log();
        TestBarrier::setup(2);
        let (server, addr) = server_test_node(EmptyKernel::<StackedRatchet>::default(), |_| {});
        let tag = uuid::Uuid::new_v4().to_string()[..8].to_string();
        let (a, b) = (format!("a_{tag}"), format!("b_{tag}"));
        let seen: Arc<Mutex<Seen>> = Arc::new(Mutex::new([None, None]));
        let node = |me: String, peer: String, key: Key, at: usize| {
            let seen = seen.clone();
            let mut builder = citadel_sdk::test_common::node_builder();
            builder
                .with_link_manager(LinkManagerMode::Legacy)
                .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
                .with_direct_path(DirectPathPolicy::CONSERVATIVE)
                .with_max_security_level(localhost_max_security_level());
            if signed {
                let port: P2pKexIdentities = Arc::new(Store::new(key));
                builder.with_p2p_kex_identity(port);
            }
            builder
                .build(GroupTestKernel::new(move |remote, events| async move {
                    let orders = one_end(alter, remote, events, addr, me, peer).await?;
                    seen.lock().unwrap()[at] = Some(orders);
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
        outcome.unwrap_or_else(|err| panic!("{alter:?}: {err}"));
        let seen = seen.lock().unwrap().clone();
        seen
    }

    fn refused(seen: &Seen) {
        let dialler = seen[0].clone().expect("the dialler finished");
        let refusal = dialler.expect_err("the exchange is refused");
        assert!(refusal.contains("signature"), "refused as: {refusal}");
        assert_eq!(
            seen[1],
            Some(Err(String::new())),
            "the dialled end built nothing"
        );
    }

    /// The control: an unaltered signed pair agrees the owner's orders on both ends.
    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn an_unaltered_signed_pair_agrees_the_same_orders_on_both_ends() {
        let agreed = Some(Ok(Some(OWNER)));
        assert_eq!(run(Alter::Nothing, true).await, [agreed.clone(), agreed]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_dialler_s_order_altered_in_relay_is_refused() {
        refused(&run(Alter::Stage0, true).await);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_dialled_end_s_order_altered_in_relay_is_refused() {
        refused(&run(Alter::Stage1, true).await);
    }

    /// Unsigned stages carry a request nothing protects: both ends agree none.
    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn an_unsigned_pair_agrees_no_order_on_either_end() {
        let none = Some(Ok(None));
        assert_eq!(run(Alter::Nothing, false).await, [none.clone(), none]);
    }
}
