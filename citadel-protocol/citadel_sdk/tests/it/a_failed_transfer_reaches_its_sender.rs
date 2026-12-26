//! A transfer the receiver cannot store once it has accepted it ends at the sender, and the next
//! one arrives whole. To a server, and between peers whose files go directly and whose files the
//! server relays.
//!
//! The receiver's answer and its error count only from the other end of the transfer
//! (`is_transfer_with_another`).
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing", feature = "filesystem"))]
mod tests {
    use crate::common::{NodeState, ReconnectionTestKernel};
    use crate::object_requests::{client_builder, object, within, STEP_WITHIN};
    use crate::relay_pair::pair::*;
    use citadel_crypt::scramble::streaming_crypt_scrambler::BytesSource;
    use citadel_io::tokio;
    use citadel_io::tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
    use citadel_sdk::prelude::*;
    use citadel_sdk::remote_ext::results::PeerConnectSuccess;
    use citadel_sdk::test_common::{link_mode, server_info, server_test_node, wait_for_peers};
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use uuid::Uuid;

    /// What becomes of the offers, in order.
    const NOT_STORED: usize = 0;
    const STORED: usize = 1;

    /// The receiver's store, whose directory of received files can be made unusable.
    #[derive(Clone)]
    struct Store(PathBuf);

    impl Store {
        fn new() -> Self {
            Self(std::env::temp_dir().join(format!("refusing-store-{}", Uuid::new_v4())))
        }

        fn backend(&self) -> BackendType {
            BackendType::Filesystem(self.0.to_string_lossy().to_string())
        }

        /// Puts a file where the directory was, or the directory back.
        fn set_usable(&self, usable: bool) {
            let received = self.0.join("transfers");
            if usable {
                std::fs::remove_file(&received).unwrap();
                std::fs::create_dir_all(&received).unwrap();
            } else {
                std::fs::remove_dir_all(&received).unwrap();
                std::fs::write(&received, b"").unwrap();
            }
        }
    }

    async fn send<R: Ratchet>(
        remote: &impl TargetLockedRemote<R>,
        what: &str,
    ) -> Result<(), NetworkError> {
        let sent = remote.send_file(BytesSource::from(object(7)));
        tokio::time::timeout(STEP_WITHIN, sent)
            .await
            .unwrap_or_else(|_| panic!("the sender was never told: {what}"))
    }

    /// Answers offer number `nth`; true once its object is stored whole.
    async fn answer(store: &Store, nth: usize, mut offer: ObjectTransferHandler) -> bool {
        match nth {
            NOT_STORED => store.set_usable(false),
            _ => store.set_usable(true),
        }
        let received = tokio::time::timeout(STEP_WITHIN, offer.receive_file()).await;
        let received = received.unwrap_or_else(|_| panic!("offer {nth}: the receiver hung"));
        received.is_ok_and(|path| std::fs::read(path).unwrap() == object(7))
    }

    /// Cannot store its first transfer, and stores the second.
    struct ChoosyServer {
        store: Store,
        offered: AtomicUsize,
        /// Each offer's number and whether its object was stored whole, once that is known.
        answered: UnboundedSender<(usize, bool)>,
    }

    #[async_trait]
    impl NetKernel<StackedRatchet> for ChoosyServer {
        fn load_remote(&mut self, _: NodeRemote<StackedRatchet>) -> Result<(), NetworkError> {
            Ok(())
        }

        async fn on_start(&self) -> Result<(), NetworkError> {
            Ok(())
        }

        async fn on_node_event_received(
            &self,
            event: NodeResult<StackedRatchet>,
        ) -> Result<(), NetworkError> {
            if let NodeResult::ObjectTransferHandle(ObjectTransferHandle { handle, .. }) = event {
                let nth = self.offered.fetch_add(1, Ordering::SeqCst);
                let (store, answered) = (self.store.clone(), self.answered.clone());
                drop(tokio::spawn(async move {
                    let stored = answer(&store, nth, handle).await;
                    let _ = answered.send((nth, stored));
                }));
            }
            Ok(())
        }

        async fn on_stop(&mut self) -> Result<(), NetworkError> {
            Ok(())
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn from_a_server() {
        citadel_logging::setup_log();
        let store = Store::new();
        let (answered, mut answers) = unbounded_channel();
        let kernel = ChoosyServer {
            store: store.clone(),
            offered: AtomicUsize::new(0),
            answered,
        };
        let backend = store.backend();
        let (server, addr) = server_test_node(kernel, |builder| {
            let _ = builder.with_backend(backend);
        });
        let kernel = ReconnectionTestKernel::new(
            Arc::new(NodeState::default()),
            move |remote: NodeRemote<StackedRatchet>, _| async move {
                let accept = CertVerification::SelfSignedAccepted;
                let _registered = remote
                    .register_with_defaults(addr, "sender", "sender", "password123", accept)
                    .await?;
                let auth = AuthenticationRequest::credentialed("sender", "password123");
                let conn = remote.connect_with_defaults(auth, accept).await?;
                assert!(send(&conn.remote, "not stored").await.is_err());
                within("the second file", send(&conn.remote, "stored")).await?;
                remote.shutdown().await
            },
        );
        let client = client_builder().build(kernel).unwrap();
        // The server is done with a file later than its sender is.
        let both = async {
            let _ = client.await.expect("the client failed");
            let two = async { [answers.recv().await, answers.recv().await] };
            let two = tokio::time::timeout(STEP_WITHIN, two).await;
            two.expect("the server never finished with a file")
        };
        let mut outcomes = tokio::select! {
            outcomes = both => outcomes,
            res = server => panic!("the server ended first: {:?}", res.map(|_| ())),
        };
        let _ = std::fs::remove_dir_all(&store.0);
        outcomes.sort();
        assert_eq!(outcomes, [Some((NOT_STORED, false)), Some((STORED, true))]);
    }

    const SENDER: usize = 0;

    async fn between_peers(configure: impl Fn(usize, &mut DefaultNodeBuilder)) {
        let store = Store::new();
        let at_receiver = store.clone();
        let peer: Peer = Arc::new(move |me, mut conn: PeerConnectSuccess<StackedRatchet>| {
            let store = at_receiver.clone();
            Box::pin(async move {
                let mut offers = conn.get_incoming_file_transfer_handle().unwrap();
                for nth in [NOT_STORED, STORED] {
                    wait_for_peers().await;
                    if me == SENDER {
                        let sent = send(&conn.remote, &format!("offer {nth}")).await;
                        assert_eq!(sent.is_ok(), nth == STORED, "offer {nth}: {sent:?}");
                    } else {
                        let offer = tokio::time::timeout(STEP_WITHIN, offers.recv()).await;
                        let offer = offer.unwrap_or_else(|_| panic!("offer {nth} never came"));
                        let stored = answer(&store, nth, offer.unwrap()).await;
                        assert_eq!(stored, nth == STORED, "offer {nth}");
                    }
                }
                wait_for_peers().await;
            })
        });
        let backend = store.backend();
        run_pair_built(
            server_info::<StackedRatchet>(),
            None,
            UdpMode::Disabled,
            peer,
            Arc::new(|_, _| {}),
            |me, builder| {
                configure(me, builder);
                if me != SENDER {
                    let _ = builder.with_backend(backend.clone());
                }
            },
        )
        .await;
        let _ = std::fs::remove_dir_all(&store.0);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn from_a_peer_sent_to_directly() {
        between_peers(|_, builder| {
            let _ = builder.with_link_manager(link_mode());
        })
        .await
    }

    /// With WebRTC as their only direct transport, files keep to the server relay.
    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn from_a_peer_sent_to_through_the_relay() {
        between_peers(|_, builder| {
            let _ = builder
                .with_link_manager(link_mode())
                .with_direct_transports(DirectTransports::WEBRTC);
        })
        .await
    }
}
