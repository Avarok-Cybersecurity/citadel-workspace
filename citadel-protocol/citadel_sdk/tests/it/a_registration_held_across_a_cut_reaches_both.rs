#![cfg(not(target_family = "wasm"))]
//! Two accounts ask each other to connect, and the second one's stream ends while the server
//! handles its request: both learn that they are connected, once.
//!
//! ```text
//! A: asks B; the request reaches B
//! B: asks A; the server takes that as an acceptance, and its store holds the first step
//! B's stream is reset; B heals; the store answers
//! A and B: each one's own request is accepted, and neither hears of it twice
//! ```

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::group::{connect, Events, PASSWORD};
    use crate::common::group_epoch::befriend;
    use crate::common::held_store::*;
    use crate::common::link_kill::KillableProxy;
    use citadel_io::tokio;
    use citadel_io::tokio::sync::Barrier;
    use citadel_sdk::prelude::*;
    use std::sync::Arc;

    /// Waits for the other account's request, before this one's own.
    async fn is_asked(events: &mut Events) {
        let asked = async {
            loop {
                let event = events.recv().await.expect("the event stream ended");
                if let Some(None) = registration(&event) {
                    return;
                }
            }
        };
        tokio::time::timeout(PATIENCE, asked)
            .await
            .expect("the first request never arrived");
    }

    /// The answer a registration signal carries, if it is one.
    fn registration(event: &NodeResult<StackedRatchet>) -> Option<Option<&PeerResponse>> {
        match event {
            NodeResult::PeerEvent(PeerEvent {
                event:
                    PeerSignal::PostRegister {
                        invitee_response, ..
                    },
                ..
            }) => Some(invitee_response.as_ref()),
            _ => None,
        }
    }

    /// Nothing more about the registration is on its way: what the server had sent before it
    /// lists this account's contacts has arrived with the list.
    async fn hears_no_more(
        remote: &NodeRemote<StackedRatchet>,
        cid: u64,
        events: &mut Events,
    ) -> Result<(), NetworkError> {
        let contacts = remote.get_local_group_mutual_peers(cid).await?;
        assert_eq!(contacts.len(), 1, "one contact each");
        while let Ok(event) = events.try_recv() {
            let answered = matches!(registration(&event), Some(Some(_)));
            assert!(!answered, "answered a second time: {event:?}");
        }
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn both_are_connected_when_the_seconds_stream_ends_midway() {
        let (server, server_addr, hold, _clock) = held_server();
        let proxy = KillableProxy::start(server_addr).await;
        let sync = Arc::new(Barrier::new(2));
        let accept = CertVerification::SelfSignedAccepted;

        let first = {
            let sync = sync.clone();
            managed_client(move |remote, mut events| async move {
                let reg = remote
                    .register_with_defaults(server_addr, "first", "first", PASSWORD, accept)
                    .await?;
                let conn = connect(&remote, "first").await?;
                sync.wait().await; // both are signed in
                let accepted = befriend(&conn, reg.cid, "first", "second");
                tokio::time::timeout(PATIENCE * 2, accepted)
                    .await
                    .expect("the first was never told")?;
                sync.wait().await; // both were told
                hears_no_more(&remote, reg.cid, &mut events).await?;
                sync.wait().await;
                remote.shutdown().await
            })
        };
        let second = managed_client(move |remote, mut events| async move {
            let reg = remote
                .register_with_defaults(proxy.addr, "second", "second", PASSWORD, accept)
                .await?;
            let conn = connect(&remote, "second").await?;
            sync.wait().await; // both are signed in
            is_asked(&mut events).await;
            hold.hold(SETTLES_A_REQUEST);
            let accepted = befriend(&conn, reg.cid, "second", "first");
            let cut = async {
                hold.holding(1).await;
                proxy.reset();
                heals(&mut events).await;
                hold.release();
            };
            let accepted = async {
                tokio::time::timeout(PATIENCE * 2, accepted)
                    .await
                    .expect("the second was never told")
            };
            let (accepted, ()) = tokio::join!(accepted, cut);
            accepted?;
            sync.wait().await; // both were told
            hears_no_more(&remote, reg.cid, &mut events).await?;
            sync.wait().await;
            remote.shutdown().await
        });
        crate::common::group::run_pair(server, first, second).await;
    }
}
