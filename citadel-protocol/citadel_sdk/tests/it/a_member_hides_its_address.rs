//! A member whose own connections go through its program's tunnel asks its server not to give its
//! address to other members (`proto::address_wish`): from the first key exchange after sign-in,
//! or from the moment it asks during a session. The pair links and talks all the same, over what
//! its ends exchange themselves. Who does not ask is told of as before, and so is one whose
//! server is too old to be asked.
//!
//! What a member is told is read where the server relays it (a test hook). The way out is the
//! process's, so each test needs a process of its own (nextest).
#![cfg(unix)]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::dials::{channel_from, offer_put_to_kernel, settings};
    use crate::group::{register_connect_and_befriend, Events, GroupTestKernel};
    use citadel_io::egress::{Egress, Made, Side, Use};
    use citadel_io::tokio;
    use citadel_proto::test_hooks::kex::address_given_to;
    use citadel_sdk::prefabs::server::empty::EmptyKernel;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::{server_test_node, wait_for_peers, TestBarrier};
    use citadel_types::user::username_to_cid;
    use futures::StreamExt;
    use std::collections::HashSet;
    use std::io;
    use std::net::IpAddr;
    use std::os::fd::BorrowedFd;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    /// The accounts that hide this computer's address.
    #[derive(Clone, Default)]
    struct Hidden(Arc<Mutex<HashSet<u64>>>);

    impl Egress for Hidden {
        fn side(&self, _what: Option<Use>) -> Side {
            Side::Outside
        }
        fn making(&self, _side: Side, make: &mut dyn FnMut()) -> io::Result<()> {
            make();
            Ok(())
        }
        fn made(&self, _socket: BorrowedFd<'_>, _made: Made) -> io::Result<()> {
            Ok(())
        }
        fn restricted(&self) -> bool {
            false
        }
        fn hides_address_of(&self, session_cid: u64) -> bool {
            self.0.lock().unwrap().contains(&session_cid)
        }
        fn offers(&self, _what: Option<Use>, _address: IpAddr) -> bool {
            true
        }
    }

    /// When an end starts to hide its address.
    #[derive(Clone, Copy, PartialEq)]
    enum Hides {
        Never,
        FromSignIn,
        /// Signed in, and before it dials or answers.
        Later,
    }

    /// Whether the server keeps `cid`'s wish, once asked.
    async fn asks(remote: &NodeRemote<StackedRatchet>, cid: u64) -> bool {
        let command = PeerSignal::AddressWish {
            session_cid: cid,
            withhold: true,
            kept: None,
        };
        let request = NodeRequest::PeerCommand(PeerCommand {
            session_cid: cid,
            command,
        });
        let mut answers = remote.send_callback_subscription(request).await.unwrap();
        while let Some(answer) = answers.next().await {
            if let NodeResult::PeerEvent(PeerEvent {
                event:
                    PeerSignal::AddressWish {
                        kept: Some(kept), ..
                    },
                ..
            }) = answer
            {
                return kept;
            }
        }
        panic!("the wish was never answered");
    }

    struct Case {
        hides: [Hides; 2],
        /// The server answers the wish.
        kept: bool,
    }

    /// `a_…` (0) dials, `b_…` (1) accepts, and each reads a message of the other's.
    async fn one_end(
        case: Arc<Case>,
        me: usize,
        remote: NodeRemote<StackedRatchet>,
        mut events: Events,
        addr: std::net::SocketAddr,
        names: [String; 2],
        hidden: Hidden,
    ) -> Result<(), NetworkError> {
        let (name, peer) = (&names[me], &names[1 - me]);
        let conn = register_connect_and_befriend(&remote, addr, name, peer).await?;
        let target = conn.find_target(conn.cid, peer.clone()).await?;
        assert_eq!(conn.cid, username_to_cid(name));
        if case.hides[me] == Hides::Later {
            hidden.0.lock().unwrap().insert(conn.cid);
            assert_eq!(asks(&remote, conn.cid).await, case.kept);
        }
        wait_for_peers().await;
        let channel = if me == 0 {
            let level = settings(SecurityLevel::Standard);
            let dial = target.connect_to_peer_custom(level, UdpMode::Disabled, None);
            channel_from(Some(dial), &mut events).await
        } else {
            let offer = offer_put_to_kernel(&mut events).await;
            citadel_sdk::responses::peer_connect(offer, true, &remote, None).await?;
            channel_from(None::<std::future::Pending<_>>, &mut events).await
        };
        let (mut tx, mut rx) = channel.split();
        tx.send(SecBuffer::from(name.as_bytes())).await?;
        assert_eq!(rx.next().await.unwrap().as_ref(), peer.as_bytes());
        wait_for_peers().await;
        let told = address_given_to(conn.cid).expect("the server told this end of the other");
        let none = case.hides[1 - me] != Hides::Never && case.kept;
        assert_eq!(
            told.peer_remote_addr_visible_from_server
                .ip()
                .is_unspecified(),
            none,
            "end {me}: {told:?}"
        );
        assert_eq!(told.peer_nat.ip_addr_info().is_none(), none, "{told:?}");
        wait_for_peers().await;
        conn.shutdown_kernel().await
    }

    async fn run(case: Case) {
        citadel_logging::setup_log();
        TestBarrier::setup(2);
        let hidden = Hidden::default();
        citadel_io::egress::install(Box::new(hidden.clone())).unwrap();
        let (server, addr) = server_test_node(EmptyKernel::<StackedRatchet>::default(), |_| {});
        if !case.kept {
            citadel_proto::test_hooks::server_announces(addr, (0, 12, 20));
        }
        let tag = &uuid::Uuid::new_v4().to_string()[..8];
        let names = [format!("a_{tag}"), format!("b_{tag}")];
        for (name, hides) in names.iter().zip(case.hides) {
            if hides == Hides::FromSignIn {
                hidden.0.lock().unwrap().insert(username_to_cid(name));
            }
        }
        let case = Arc::new(case);
        let node = |me: usize| {
            let (case, names, hidden) = (case.clone(), names.clone(), hidden.clone());
            citadel_sdk::test_common::node_builder()
                .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
                .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
                .with_direct_path(DirectPathPolicy::CONSERVATIVE)
                .with_link_manager(LinkManagerMode::production().unwrap())
                .build(GroupTestKernel::new(move |remote, events| {
                    one_end(case, me, remote, events, addr, names, hidden)
                }))
                .unwrap()
        };
        let clients = futures::future::try_join(node(0), node(1));
        tokio::time::timeout(Duration::from_secs(100), async move {
            tokio::select! {
                res = server => panic!("the server ended: {:?}", res.map(|_| ())),
                res = clients => res.map(|_| ()),
            }
        })
        .await
        .expect("the test timed out")
        .unwrap();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn members_that_do_not_ask_are_told_of_as_before() {
        let hides = [Hides::Never; 2];
        run(Case { hides, kept: true }).await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn the_first_exchange_after_sign_in_names_no_address() {
        let hides = [Hides::FromSignIn, Hides::Never];
        run(Case { hides, kept: true }).await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn two_members_that_both_hide_reach_each_other() {
        let hides = [Hides::FromSignIn; 2];
        run(Case { hides, kept: true }).await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_member_that_asks_during_its_session_is_hidden_from_then_on() {
        let hides = [Hides::Never, Hides::Later];
        run(Case { hides, kept: true }).await;
    }

    /// Nothing waits, and the program is told that its address is still given.
    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn an_older_server_is_not_asked_and_the_pair_links_as_before() {
        let hides = [Hides::Later, Hides::FromSignIn];
        run(Case { hides, kept: false }).await;
    }
}
