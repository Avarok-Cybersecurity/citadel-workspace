//! Every socket a client's node makes says which link it is for (`citadel_io::egress`), so a
//! program with a tunnel can decide where it goes: the link to the server as it heals and is
//! signed in again, and a pair's own as it goes direct, moves to a fresh socket, and goes direct
//! again after a resume.
//!
//! Over a real server and a real direct route on this computer. The way out is the process's, so
//! this needs a process of its own (nextest).
#![cfg(unix)]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::half_open::{login_after_local_teardown, standard, PASSWORD};
    use crate::relay_pair::park::{
        expire_server_hold, run_parked_with_datagrams, End, STEP_WITHIN,
    };
    use crate::relay_pair::resign::{heal_runs_out, next};
    use citadel_io::egress::{Egress, Made, Side, Use};
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use std::io;
    use std::net::IpAddr;
    use std::os::fd::BorrowedFd;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    #[derive(Clone, Default)]
    struct Seen(Arc<Mutex<Vec<Option<Use>>>>);

    impl Egress for Seen {
        fn side(&self, _what: Option<Use>) -> Side {
            Side::Outside
        }
        fn making(&self, _side: Side, make: &mut dyn FnMut()) -> io::Result<()> {
            make();
            Ok(())
        }
        fn made(&self, _socket: BorrowedFd<'_>, made: Made) -> io::Result<()> {
            self.0.lock().unwrap().push(made.what);
            Ok(())
        }
        fn restricted(&self) -> bool {
            false
        }
        fn hides_address_of(&self, _session_cid: u64) -> bool {
            false
        }
        fn offers(&self, _what: Option<Use>, _address: IpAddr) -> bool {
            true
        }
    }

    impl Seen {
        fn since_the_last_look(&self) -> Vec<Option<Use>> {
            std::mem::take(&mut self.0.lock().unwrap())
        }
    }

    async fn goes_direct(end: &End) {
        let path = tokio::time::timeout(STEP_WITHIN, end.cell.ensure_direct()).await;
        assert_eq!(path.unwrap().unwrap(), P2pPath::Direct, "peer {}", end.me);
    }

    async fn parks(cell: &P2pPathCell) {
        let parked = async {
            while !cell.is_parked() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        };
        tokio::time::timeout(STEP_WITHIN, parked).await.unwrap();
    }

    /// What was made since the last look: something, each for one of `links` and all of them there.
    fn only(seen: &Seen, links: &[Use], when: &str) {
        let made = seen.since_the_last_look();
        let known = |what: &Option<Use>| what.is_some_and(|what| links.contains(&what));
        assert!(made.iter().all(known), "{when}: {made:?}");
        assert!(
            links.iter().all(|l| made.contains(&Some(*l))),
            "{when}: {made:?}"
        );
    }

    async fn scenario(mut end: End, seen: Seen) -> Result<(), NetworkError> {
        let cids = [0, 1].map(|n| {
            let accounts = end.remote.account_manager().get_persistence_handler();
            accounts.get_cid_by_username(&end.usernames[n])
        });
        let pair = [0, 1].map(|n: usize| Use::Peer {
            session_cid: cids[n],
            peer_cid: cids[1 - n],
        });
        let server = Use::Server { cid: cids[0] };
        goes_direct(&end).await;
        wait_for_peers().await;
        if end.me == 0 {
            let made = seen.since_the_last_look();
            for link in pair {
                assert!(made.contains(&Some(link)), "going direct: {made:?}");
            }
        }
        wait_for_peers().await;
        if end.me == 0 {
            end.proxy.refuse(true);
            end.proxy.cut();
        }
        wait_for_peers().await;
        // The server lets the session go before the heal's next attempt, which it then refuses.
        if end.me == 1 {
            expire_server_hold(&end.server_clock, || end.cell.is_parked()).await;
        }
        wait_for_peers().await;
        if end.me == 0 {
            end.proxy.refuse(false);
            heal_runs_out(&end.state, &end.clock).await;
            parks(&end.cell).await;
        }
        wait_for_peers().await;
        if end.me == 0 {
            only(&seen, &[server], "the server's link heals");
        }
        wait_for_peers().await;
        let mut fresh = None;
        if end.me == 0 {
            let name = &end.usernames[0];
            fresh = Some(
                login_after_local_teardown(&end.remote, name, PASSWORD, standard(false)).await?,
            );
        }
        // A message each way: the link is resumed at both ends.
        end.tx.send(SecBuffer::from(&b"back"[..])).await?;
        next(&mut end.rx, "a message over the resumed link").await;
        goes_direct(&end).await;
        wait_for_peers().await;
        if end.me == 0 {
            only(
                &seen,
                &[server, pair[0], pair[1]],
                "signed in and direct again",
            );
        }
        wait_for_peers().await;
        end.remote.rebind_local()?;
        wait_for_peers().await;
        if end.me == 0 {
            let moved = seen.since_the_last_look();
            assert!(!moved.is_empty() && !moved.contains(&None), "{moved:?}");
        }
        wait_for_peers().await;
        drop(fresh);
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_link_keeps_what_it_is_for_as_it_heals_moves_and_resumes() {
        let seen = Seen::default();
        citadel_io::egress::install(Box::new(seen.clone())).unwrap();
        run_parked_with_datagrams(Arc::new(move |end: End| {
            Box::pin(scenario(end, seen.clone()))
        }))
        .await;
    }
}
