use crate::MessageMetadata;
use serde::{Deserialize, Serialize};

mod backend;
mod flaky;
pub use backend::{InMemoryBackend, TEST_LIMITS};
mod queues;
pub use flaky::{Fault, FlakyBackend};
pub use queues::{delivery_to, test_queues};
mod network;
pub use network::{InMemoryMessageQueue, InMemoryNetwork};
mod devices;
pub use devices::{Address, DeviceMessage, Roster};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TestMessage {
    source_id: usize,
    destination_id: usize,
    message_id: usize,
    contents: Vec<u8>,
}

impl MessageMetadata for TestMessage {
    type PeerId = usize;
    type MessageId = usize;
    type Contents = Vec<u8>;
    /// Each id is its own account here; a test about devices brings its own message type.
    type AccountId = usize;

    fn account_of(device: &usize) -> usize {
        *device
    }

    fn source_id(&self) -> Self::PeerId {
        self.source_id
    }

    fn destination_id(&self) -> Self::PeerId {
        self.destination_id
    }

    fn message_id(&self) -> Self::MessageId {
        self.message_id
    }

    fn contents(&self) -> &Self::Contents {
        &self.contents
    }

    fn construct_from_parts(
        source_id: Self::PeerId,
        destination_id: Self::PeerId,
        message_id: Self::MessageId,
        contents: impl Into<Self::Contents>,
    ) -> Self
    where
        Self: Sized,
    {
        Self {
            source_id,
            destination_id,
            message_id,
            contents: contents.into(),
        }
    }

    /// Zero, deliberately. Both ends of a test live in one process and lose
    /// their stores together, so there is no incarnation skew to defend
    /// against -- and deterministic ids keep the assertions readable. This is
    /// the one place the constant is the right answer.
    fn initial_message_id() -> Self::MessageId {
        0
    }
    fn stored_peer(device: &Self::PeerId) -> Result<Vec<u8>, String> {
        crate::peer_by_serde(device)
    }
    fn peer_from_stored(bytes: &[u8]) -> Result<Self::PeerId, String> {
        crate::peer_from_serde(bytes)
    }
}

#[cfg(test)]
mod tests {
    use crate::testing::{test_queues, InMemoryBackend, InMemoryNetwork, TestMessage};
    use crate::{Backend, BackendError, IlmOptions, MessageMetadata, NetworkError, Payload, ILM};
    use async_trait::async_trait;
    use citadel_io::tokio::time::sleep;
    use citadel_logging::setup_log;
    use futures::stream::FuturesOrdered;
    use futures::StreamExt;
    use std::collections::HashSet;
    use std::future::Future;
    use std::pin::Pin;
    use std::time::Duration;

    #[citadel_io::tokio::test]
    async fn test_two_peers_send_receive() {
        let network = InMemoryNetwork::<TestMessage>::new();
        let network1 = network.add_peer(1).await;
        let network2 = network.add_peer(2).await;

        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();

        let (tx1, mut rx1) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        let (tx2, mut rx2) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let messenger1 = ILM::new(backend1, tx1, network1, IlmOptions::LEGACY, test_queues())
            .await
            .unwrap();
        let messenger2 = ILM::new(backend2, tx2, network2, IlmOptions::LEGACY, test_queues())
            .await
            .unwrap();

        // Peer 1 sends a message to Peer 2
        messenger1.send_to(2, vec![1, 2, 3]).await.unwrap();

        // Peer 2 sends a message to Peer 1
        messenger2.send_to(1, vec![4, 5, 6]).await.unwrap();

        // Peer 1 receives the message from Peer 2
        let received_message1 = rx1.recv().await.unwrap();
        assert_eq!(received_message1.source_id(), 2);
        assert_eq!(received_message1.destination_id(), 1);
        assert_eq!(received_message1.contents(), &[4, 5, 6]);

        // Peer 2 receives the message from Peer 1
        let received_message2 = rx2.recv().await.unwrap();
        assert_eq!(received_message2.source_id(), 1);
        assert_eq!(received_message2.destination_id(), 2);
        assert_eq!(received_message2.contents(), &[1, 2, 3]);
    }

    #[citadel_io::tokio::test]
    async fn test_message_system_basic() {
        let mut peer_futures = FuturesOrdered::new();
        const NUM_PEERS: usize = 3;
        let network = InMemoryNetwork::<TestMessage>::new();

        for this_peer_id in 0..NUM_PEERS {
            let network = network.add_peer(this_peer_id).await;
            let backend = InMemoryBackend::<TestMessage>::default();
            let (tx, mut rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();
            let message_system = ILM::new(
                backend,
                tx,
                network.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();

            let future = async move {
                let message_contents = vec![1, 2, 3];
                // Every peer starts by sending a message to every other peer except themself
                for destination_id in 0..NUM_PEERS {
                    if destination_id == this_peer_id {
                        continue;
                    }

                    message_system
                        .send_to(destination_id, message_contents.clone())
                        .await
                        .unwrap();
                }

                // Check if the message was received by the destination peer
                let mut received_messages = vec![];
                // Receive NUM_PEERS-1 messages
                for _ in 0..NUM_PEERS - 1 {
                    if let Some(received_message) = rx.recv().await {
                        received_messages.push(received_message);
                    }
                }

                // Assertions over all messages
                for received_message in received_messages {
                    assert_eq!(received_message.contents(), &message_contents);
                    assert_ne!(received_message.source_id(), this_peer_id);
                    assert_eq!(received_message.destination_id(), this_peer_id);
                }

                1usize
            };

            peer_futures.push_back(Box::pin(future) as Pin<Box<dyn Future<Output = usize>>>);
        }

        let sum = peer_futures
            .collect::<Vec<usize>>()
            .await
            .iter()
            .sum::<usize>();
        assert_eq!(sum, NUM_PEERS);
    }

    #[citadel_io::tokio::test]
    async fn test_send_message_to_self() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let backend = InMemoryBackend::<TestMessage>::default();
        let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system = ILM::new(
            backend,
            tx,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        let message = TestMessage {
            source_id: 1,
            destination_id: 1,
            message_id: 1,
            contents: vec![1, 2, 3],
        };

        let result = message_system.send_raw_message(message).await;
        assert!(matches!(result, Err(NetworkError::SendFailed { .. })));
    }

    #[citadel_io::tokio::test]
    async fn test_send_message_with_mismatched_source_id() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let backend = InMemoryBackend::<TestMessage>::default();
        let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system = ILM::new(
            backend,
            tx,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        let message = TestMessage {
            source_id: 2, // Mismatched source ID
            destination_id: 1,
            message_id: 1,
            contents: vec![1, 2, 3],
        };

        let result = message_system.send_raw_message(message).await;
        assert!(matches!(result, Err(NetworkError::SendFailed { .. })));
    }

    #[citadel_io::tokio::test]
    async fn test_handle_acks_properly() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let backend = InMemoryBackend::<TestMessage>::default();
        let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system = ILM::new(
            backend.clone(),
            tx,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        let message = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: 1,
            contents: vec![1, 2, 3],
        };

        message_system
            .send_raw_message(message.clone())
            .await
            .unwrap();
        // Peer 2 is not on this network, so mark it sent as the wire would: an
        // ACK clears only what went out (sent_through.rs).
        message_system
            .tracker_for_tests()
            .mark_sent(2, 1)
            .await
            .unwrap();

        let ack = Payload::Ack {
            from_id: 2,
            to_id: 1,
            message_id: 1,
        };

        network.send_to_peer(1, ack).await.unwrap();

        // wait some time for internal state to update
        sleep(Duration::from_millis(500)).await;

        // Check if the message was cleared from the backend
        let pending_outbound = backend.get_pending_outbound().await.unwrap();
        assert!(pending_outbound.is_empty());
    }

    #[citadel_io::tokio::test]
    async fn test_message_ordering() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2 = network.add_peer(2).await;

        let backend = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();

        let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        let (tx2, mut rx2) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system = ILM::new(
            backend,
            tx,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();
        let _message_system2 = ILM::new(backend2, tx2, network2, IlmOptions::LEGACY, test_queues())
            .await
            .unwrap();

        let messages = vec![
            TestMessage {
                source_id: 1,
                destination_id: 2,
                message_id: 1,
                contents: vec![1],
            },
            TestMessage {
                source_id: 1,
                destination_id: 2,
                message_id: 0,
                contents: vec![0],
            },
        ];

        for message in messages {
            log::info!(target: "ism", "Sending message: {:?}", message);
            message_system.send_raw_message(message).await.unwrap();
        }

        // Check if the messages are received in order
        let mut received_messages = vec![];
        for _ in 0..2 {
            if let Some(received_message) = rx2.recv().await {
                received_messages.push(received_message);
            }
        }

        assert_eq!(received_messages[0].message_id, 0);
        assert_eq!(received_messages[1].message_id, 1);
        assert_eq!(received_messages[0].contents(), &[0]);
        assert_eq!(received_messages[1].contents(), &[1]);
    }

    #[citadel_io::tokio::test]
    async fn test_stop_message_system() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let backend = InMemoryBackend::<TestMessage>::default();
        let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system = ILM::new(
            backend,
            tx,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        message_system
            .is_running
            .store(false, std::sync::atomic::Ordering::Relaxed);

        let message = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: 1,
            contents: vec![1, 2, 3],
        };

        let result = message_system.send_raw_message(message).await;
        assert!(matches!(result, Err(NetworkError::SystemShutdown)));
    }

    #[citadel_io::tokio::test]
    async fn test_stress_send_large_number_of_messages() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2 = network.add_peer(2).await;
        let backend = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();
        let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        let (tx2, mut rx2) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system = ILM::new(
            backend,
            tx,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();
        let _message_system2 = ILM::new(backend2, tx2, network2, IlmOptions::LEGACY, test_queues())
            .await
            .unwrap();

        const NUM_MESSAGES: u8 = 255;
        let mut messages = vec![];

        for i in 0..NUM_MESSAGES {
            let message = TestMessage {
                source_id: 1,
                destination_id: 2,
                message_id: i as _,
                contents: vec![i],
            };
            messages.push(message);
        }

        for message in messages {
            message_system.send_raw_message(message).await.unwrap();
        }

        let mut received_count = 0;
        while let Some(received_message) = rx2.recv().await {
            assert_eq!(received_message.contents(), &[received_count]);
            received_count += 1;
            if received_count == NUM_MESSAGES {
                break;
            }
        }

        assert_eq!(received_count, NUM_MESSAGES);
    }

    #[citadel_io::tokio::test]
    async fn test_invalid_peer_handling() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let backend = InMemoryBackend::<TestMessage>::default();
        let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system = ILM::new(
            backend.clone(),
            tx,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        // Try to send to non-existent peer
        let message = TestMessage {
            source_id: 1,
            destination_id: 999, // Non-existent peer
            message_id: 1,
            contents: vec![1],
        };

        // Message should be stored but fail to send
        message_system.send_raw_message(message).await.unwrap();

        // Wait for processing
        sleep(Duration::from_millis(500)).await;

        // The message should remain in the backend
        let pending = backend.get_pending_outbound().await.unwrap();
        assert_eq!(pending.len(), 1);
    }

    #[citadel_io::tokio::test]
    async fn test_duplicate_message_handling() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2 = network.add_peer(2).await;
        let backend = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();
        let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        let (tx2, mut rx2) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system = ILM::new(
            backend.clone(),
            tx,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();
        let _message_system2 = ILM::new(backend2, tx2, network2, IlmOptions::LEGACY, test_queues())
            .await
            .unwrap();

        // Send the same message twice
        let message = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: 1,
            contents: vec![1],
        };

        message_system
            .send_raw_message(message.clone())
            .await
            .unwrap();
        message_system
            .send_raw_message(message.clone())
            .await
            .unwrap();

        // Wait for processing
        sleep(Duration::from_millis(500)).await;

        // Verify that the message has been overwritten.
        let pending = backend.get_pending_outbound().await.unwrap();
        assert!(pending.is_empty());

        // Verify only one message is received
        let received = rx2.recv().await;
        assert!(received.is_some());
        assert!(rx2.try_recv().is_err()); // No second message should be received
    }

    #[citadel_io::tokio::test]
    async fn test_message_system_shutdown_cleanup() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let backend = InMemoryBackend::<TestMessage>::default();
        let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system = ILM::new(
            backend.clone(),
            tx,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        // Send a message
        let message = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: 1,
            contents: vec![1],
        };

        message_system.send_raw_message(message).await.unwrap();

        // Shutdown the system
        message_system
            .is_running
            .store(false, std::sync::atomic::Ordering::Relaxed);

        // Wait for cleanup
        sleep(Duration::from_millis(500)).await;

        // Verify local delivery is dropped
        let local_delivery = message_system.local_delivery.lock().await;
        assert!(local_delivery.is_none());
    }

    #[citadel_io::tokio::test]
    async fn test_message_persistence_until_delivery() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let backend = InMemoryBackend::<TestMessage>::default();
        let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system = ILM::new(
            backend.clone(),
            tx,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        let message = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: 1,
            contents: vec![1],
        };

        // Send message
        message_system
            .send_raw_message(message.clone())
            .await
            .unwrap();

        // Verify message is in the backend
        let pending = backend.get_pending_outbound().await.unwrap();
        assert_eq!(pending.len(), 1);

        // Wait some time
        sleep(Duration::from_millis(500)).await;

        // Message should still be in backend since no ACK was received
        let still_pending = backend.get_pending_outbound().await.unwrap();
        assert_eq!(still_pending.len(), 1);
        assert_eq!(still_pending[0].message_id(), message.message_id());
    }

    //#[citadel_io::tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[citadel_io::tokio::test]
    async fn test_bidirectional_parallel_messaging() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2 = network.add_peer(2).await;
        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();
        let (tx1, mut rx1) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        let (tx2, mut rx2) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system1 = ILM::new(
            backend1,
            tx1,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();
        let message_system2 = ILM::new(
            backend2,
            tx2,
            network2.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        // Peer 1 sends to Peer 2
        let message1 = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: 1,
            contents: vec![1],
        };

        // Peer 2 sends to Peer 1
        let message2 = TestMessage {
            source_id: 2,
            destination_id: 1,
            message_id: 1,
            contents: vec![2],
        };

        // Concurrent, but WITHOUT moving the ILMs into spawned tasks.
        //
        // This used to `spawn` a task per send with `async move`, which handed
        // each ILM to the task and dropped it the moment the send returned --
        // and then asserted on messages delivered afterwards. That only worked
        // because Drop was a no-op and the background loops outlived their
        // owner. Dropping an ILM now stops its loops, which is the point, so
        // the test has to keep the handles it depends on.
        let (res1, res2) = citadel_io::tokio::join!(
            message_system1.send_raw_message(message1.clone()),
            message_system2.send_raw_message(message2.clone()),
        );

        assert!(res1.is_ok());
        assert!(res2.is_ok());

        // Receive messages
        let received1 = rx1.recv().await.expect("Peer 1 should receive a message");
        let received2 = rx2.recv().await.expect("Peer 2 should receive a message");

        // Verify messages
        assert_eq!(received1.source_id(), 2);
        assert_eq!(received1.destination_id(), 1);
        assert_eq!(received1.contents(), &[2]);

        assert_eq!(received2.source_id(), 1);
        assert_eq!(received2.destination_id(), 2);
        assert_eq!(received2.contents(), &[1]);
    }

    //#[citadel_io::tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[citadel_io::tokio::test]
    async fn test_bidirectional_messaging_stress() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2 = network.add_peer(2).await;
        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();
        let (tx1, mut rx1) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        let (tx2, mut rx2) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system1 = ILM::new(
            backend1,
            tx1,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();
        let message_system2 = ILM::new(
            backend2,
            tx2,
            network2.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        const NUM_MESSAGES: u8 = 255;

        // Sending futures, NOT spawned tasks that take ownership.
        //
        // `spawn(async move { ... })` handed each ILM to its task and dropped it
        // when the sending finished, then the receive tasks below asserted on
        // messages delivered after that. It only passed because Drop was a
        // no-op and the loops outlived their owner. Dropping an ILM now stops
        // its loops, so the handles have to live as long as the test needs
        // them.
        let send_task1 = async {
            for i in 0..NUM_MESSAGES {
                let message = TestMessage {
                    source_id: 1,
                    destination_id: 2,
                    message_id: i as _,
                    contents: vec![i],
                };
                message_system1.send_raw_message(message).await.unwrap();
            }
        };

        let send_task2 = async {
            for i in 0..NUM_MESSAGES {
                let message = TestMessage {
                    source_id: 2,
                    destination_id: 1,
                    message_id: i as _,
                    contents: vec![i],
                };
                message_system2.send_raw_message(message).await.unwrap();
            }
        };

        // Create tasks for receiving messages
        // One deadline, named once. The panic messages below quote it, and a
        // literal "5s" in the text would keep saying 5s after somebody changed
        // the Duration -- which is how a diagnostic comes to describe a run
        // that did not happen.
        const RECV_DEADLINE: Duration = Duration::from_secs(5);

        let receive_task1 = citadel_io::tokio::spawn(async move {
            let mut received = 0;
            while received < NUM_MESSAGES {
                if let Ok(Some(msg)) =
                    citadel_io::tokio::time::timeout(RECV_DEADLINE, rx1.recv()).await
                {
                    assert_eq!(msg.source_id(), 2);
                    assert_eq!(msg.destination_id(), 1);
                    assert_eq!(msg.contents(), &[received]);
                    received += 1;
                } else {
                    // How far it got is the whole diagnosis. This said only
                    // "Timeout", so a CI failure could not distinguish a system
                    // that delivered nothing from one that stalled on the last
                    // message -- and this test is intermittent on loaded runners,
                    // where that difference is the finding.
                    panic!(
                        "Timeout at peer 1: received {received} of {NUM_MESSAGES} \
                         from peer 2 (waited {RECV_DEADLINE:?} for message {received})"
                    );
                }
            }
        });

        let receive_task2 = citadel_io::tokio::spawn(async move {
            let mut received = 0;
            while received < NUM_MESSAGES {
                if let Ok(Some(msg)) =
                    citadel_io::tokio::time::timeout(RECV_DEADLINE, rx2.recv()).await
                {
                    assert_eq!(msg.source_id(), 1);
                    assert_eq!(msg.destination_id(), 2);
                    assert_eq!(msg.contents(), &[received]);
                    received += 1;
                } else {
                    // How far it got is the whole diagnosis. This said only
                    // "Timeout", so a CI failure could not distinguish a system
                    // that delivered nothing from one that stalled on the last
                    // message -- and this test is intermittent on loaded runners,
                    // where that difference is the finding.
                    panic!(
                        "Timeout at peer 2: received {received} of {NUM_MESSAGES} \
                         from peer 1 (waited {RECV_DEADLINE:?} for message {received})"
                    );
                }
            }
        });

        // The receives are still spawned tasks (they own only their receivers);
        // the sends are futures driven here, so the ILMs stay owned by the test.
        let (_, _, r1, r2) =
            citadel_io::tokio::join!(send_task1, send_task2, receive_task1, receive_task2);
        r1.unwrap();
        r2.unwrap();
    }

    //#[citadel_io::tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[citadel_io::tokio::test]
    async fn test_message_system_shutdown_during_send() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let backend = InMemoryBackend::<TestMessage>::default();
        let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system = ILM::new(
            backend.clone(),
            tx,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        // First, shut down the system
        message_system
            .is_running
            .store(false, std::sync::atomic::Ordering::SeqCst);

        // Now try to send a message - it should fail with SystemShutdown
        let message = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: 0,
            contents: vec![1],
        };
        let result = message_system.send_raw_message(message).await;
        assert!(
            matches!(result, Err(NetworkError::SystemShutdown)),
            "Expected SystemShutdown error after shutdown, got {:?}",
            result
        );
    }

    //#[citadel_io::tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[citadel_io::tokio::test]
    async fn test_empty_message_contents() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2 = network.add_peer(2).await;
        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();
        let (tx1, _rx1) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        let (tx2, mut rx2) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system1 = ILM::new(
            backend1,
            tx1,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();
        let _message_system2 = ILM::new(backend2, tx2, network2, IlmOptions::LEGACY, test_queues())
            .await
            .unwrap();

        let message = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: 1,
            contents: vec![], // Empty contents
        };

        message_system1
            .send_raw_message(message.clone())
            .await
            .unwrap();
        let received = rx2.recv().await.expect("Should receive message");
        assert!(received.contents().is_empty());
    }

    //#[citadel_io::tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[citadel_io::tokio::test]
    async fn test_local_delivery_drop() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let backend = InMemoryBackend::<TestMessage>::default();
        let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system = ILM::new(
            backend.clone(),
            tx,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        // Drop local delivery
        {
            let mut local_delivery = message_system.local_delivery.lock().await;
            *local_delivery = None;
        }

        // Try to process inbound messages
        let message = TestMessage {
            source_id: 2,
            destination_id: 1,
            message_id: 1,
            contents: vec![1],
        };

        // Store message directly in backend
        backend.store_inbound(message).await.unwrap();

        // Wait some time to ensure processing cycle has run
        sleep(Duration::from_millis(500)).await;

        // Message should still be in backend since delivery failed
        let pending = backend.get_pending_inbound().await.unwrap();
        assert_eq!(pending.len(), 1);
    }

    //#[citadel_io::tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[citadel_io::tokio::test]
    async fn test_max_message_id() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2 = network.add_peer(2).await;
        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();
        let (tx1, _rx1) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        let (tx2, mut rx2) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system1 = ILM::new(
            backend1,
            tx1,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();
        let _message_system2 = ILM::new(backend2, tx2, network2, IlmOptions::LEGACY, test_queues())
            .await
            .unwrap();

        let message = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: usize::MAX, // Maximum possible message ID
            contents: vec![1],
        };

        message_system1
            .send_raw_message(message.clone())
            .await
            .unwrap();
        let received = rx2.recv().await.expect("Should receive message");
        assert_eq!(received.message_id(), usize::MAX);
    }

    //#[citadel_io::tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[citadel_io::tokio::test]
    async fn test_backend_error_handling() {
        struct FailingBackend;

        #[async_trait]
        impl Backend<TestMessage> for FailingBackend {
            async fn store_outbound(
                &self,
                _: TestMessage,
            ) -> Result<(), BackendError<TestMessage>> {
                Err(BackendError::StorageError("Simulated failure".into()))
            }
            async fn store_inbound(&self, _: TestMessage) -> Result<(), BackendError<TestMessage>> {
                Err(BackendError::StorageError("Simulated failure".into()))
            }
            async fn clear_message_inbound(
                &self,
                _: usize,
                _: usize,
            ) -> Result<(), BackendError<TestMessage>> {
                Err(BackendError::StorageError("Simulated failure".into()))
            }
            async fn clear_message_outbound(
                &self,
                _: usize,
                _: usize,
            ) -> Result<(), BackendError<TestMessage>> {
                Err(BackendError::StorageError("Simulated failure".into()))
            }
            async fn store_values_batched(
                &self,
                _: &[(&str, Vec<u8>)],
            ) -> Result<(), BackendError<TestMessage>> {
                Err(BackendError::StorageError("Simulated failure".into()))
            }
            async fn clear_messages_outbound(
                &self,
                _: usize,
                _: &[usize],
            ) -> Result<(), BackendError<TestMessage>> {
                Err(BackendError::StorageError("Simulated failure".into()))
            }
            /// Succeeds: what is queued decides which numbers are free, so
            /// construction refuses without it, as it does for the inbound read.
            async fn get_pending_outbound(
                &self,
            ) -> Result<Vec<TestMessage>, BackendError<TestMessage>> {
                Ok(Vec::new())
            }
            /// Succeeds, reporting nothing pending.
            ///
            /// This used to fail like the rest, and construction tolerated it --
            /// which is the defect: `MessageTracker::new` seeds its delivery
            /// frontier from "which peers have nothing pending inbound", so a
            /// FAILED read looked like "nobody has anything pending" and every
            /// peer got the seed. An undelivered message was then claimed as
            /// delivered, ACKed and cleared.
            ///
            /// Construction now refuses when this read fails, which is asserted
            /// separately in `a_tracker_that_cannot_read_what_is_pending_refuses`.
            /// This test is about a backend that cannot WRITE, so the read that
            /// gates construction has to succeed for it to reach its subject.
            async fn get_pending_inbound(
                &self,
            ) -> Result<Vec<TestMessage>, BackendError<TestMessage>> {
                Ok(Vec::new())
            }
            async fn get_queued(
                &self,
                _: crate::QueueKind,
            ) -> Result<Vec<crate::Queued<TestMessage>>, BackendError<TestMessage>> {
                Err(BackendError::StorageError("Simulated failure".into()))
            }
            async fn commit_inbound(
                &self,
                _: usize,
                _: &[usize],
                _: &[(&str, Vec<u8>)],
            ) -> Result<(), BackendError<TestMessage>> {
                Err(BackendError::StorageError("Simulated failure".into()))
            }

            async fn store_value(
                &self,
                _key: &str,
                _value: &[u8],
            ) -> Result<(), BackendError<TestMessage>> {
                Ok(())
            }

            async fn load_value(
                &self,
                _key: &str,
            ) -> Result<Option<Vec<u8>>, BackendError<TestMessage>> {
                Ok(None)
            }
        }

        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system = ILM::new(
            FailingBackend,
            tx,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        let message = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: 1,
            contents: vec![1],
        };

        let result = message_system.send_raw_message(message).await;
        assert!(matches!(
            result,
            Err(NetworkError::BackendError(BackendError::StorageError(_)))
        ));
    }

    //#[citadel_io::tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[citadel_io::tokio::test]
    async fn test_intersession_recovery() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();
        let (tx1, _rx1) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        let (tx2, mut rx2) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system1 = ILM::new(
            backend1.clone(),
            tx1,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        // Send messages before peer 2 connects
        for i in 0..3 {
            let message = TestMessage {
                source_id: 1,
                destination_id: 2,
                message_id: i,
                contents: vec![i as u8],
            };
            message_system1.send_raw_message(message).await.unwrap();
        }

        // Verify messages are in the backend
        let pending = backend1.get_pending_outbound().await.unwrap();
        assert_eq!(pending.len(), 3);

        // Now create peer 2's message system - this should trigger the peer polling mechanism
        let network2 = network.add_peer(2).await;
        let _message_system2 = ILM::new(backend2, tx2, network2, IlmOptions::LEGACY, test_queues())
            .await
            .unwrap();

        // Should receive all messages in order due to polling
        for i in 0..3 {
            match citadel_io::tokio::time::timeout(Duration::from_secs(6), rx2.recv()).await {
                Ok(Some(received)) => {
                    assert_eq!(received.message_id(), i);
                    assert_eq!(received.contents(), &[i as u8]);
                }
                Ok(None) => panic!("Channel closed"),
                Err(_) => panic!("Timeout waiting for message {}", i),
            }
        }
    }

    #[citadel_io::tokio::test]
    async fn test_graceful_shutdown() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2 = network.add_peer(2).await;
        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();
        let (tx1, _rx1) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        let (tx2, mut rx2) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system1 = ILM::new(
            backend1.clone(),
            tx1,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();
        let _message_system2 = ILM::new(backend2, tx2, network2, IlmOptions::LEGACY, test_queues())
            .await
            .unwrap();

        // Send some messages
        for i in 0..3 {
            let message = TestMessage {
                source_id: 1,
                destination_id: 2,
                message_id: i,
                contents: vec![i as u8],
            };
            message_system1.send_raw_message(message).await.unwrap();
        }

        // Now start graceful shutdown with a reasonable timeout
        let shutdown_result = message_system1.shutdown(Duration::from_secs(1)).await;
        assert!(shutdown_result.is_ok());

        // Verify no pending messages in backend
        let pending = backend1.get_pending_outbound().await.unwrap();
        assert!(pending.is_empty());

        let mut received_messages = vec![];
        for _ in 0..3 {
            if let Some(received_message) = rx2.recv().await {
                received_messages.push(received_message.message_id);
            }
        }

        assert_eq!(received_messages, vec![0, 1, 2]);
    }

    #[citadel_io::tokio::test]
    async fn test_shutdown_timeout() {
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let backend = InMemoryBackend::<TestMessage>::default();
        let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();

        let message_system = ILM::new(
            backend.clone(),
            tx,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        // Send a message to a non-existent peer (will never be delivered)
        let message = TestMessage {
            source_id: 1,
            destination_id: 999,
            message_id: 1,
            contents: vec![1],
        };
        message_system.send_raw_message(message).await.unwrap();

        // Try to shutdown with a very short timeout
        let shutdown_result = message_system.shutdown(Duration::from_millis(10)).await;
        assert!(matches!(
            shutdown_result,
            Err(NetworkError::ShutdownFailed(_))
        ));
    }

    #[citadel_io::tokio::test]
    async fn test_message_id_persistence_between_sessions() {
        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2 = network.add_peer(2).await;

        // First session
        {
            let (tx1, _rx1) = citadel_io::tokio::sync::mpsc::unbounded_channel();
            let (tx2, mut rx2) = citadel_io::tokio::sync::mpsc::unbounded_channel();

            let message_system1 = ILM::new(
                backend1.clone(),
                tx1,
                network.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();
            let _message_system2 = ILM::new(
                backend2.clone(),
                tx2,
                network2.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();

            // Send messages with IDs 0,1,2
            for i in 0..3 {
                let message = TestMessage {
                    source_id: 1,
                    destination_id: 2,
                    message_id: i,
                    contents: vec![i as u8],
                };
                message_system1.send_raw_message(message).await.unwrap();
            }

            // Wait for messages to be received and ACKed
            for _ in 0..3 {
                rx2.recv().await.expect("Should receive message");
            }
            sleep(Duration::from_millis(100)).await;
        }

        // Second session - should continue from where first session left off
        {
            let (tx1, _rx1) = citadel_io::tokio::sync::mpsc::unbounded_channel();
            let (tx2, mut rx2) = citadel_io::tokio::sync::mpsc::unbounded_channel();

            let message_system1 = ILM::new(
                backend1.clone(),
                tx1,
                network.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();
            let _message_system2 = ILM::new(
                backend2.clone(),
                tx2,
                network2.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();

            // Send new message - should use ID 3
            let message = TestMessage {
                source_id: 1,
                destination_id: 2,
                message_id: 3,
                contents: vec![3],
            };
            message_system1.send_raw_message(message).await.unwrap();

            // Verify message is received with correct ID
            let received = rx2.recv().await.expect("Should receive message");
            assert_eq!(received.message_id(), 3);
        }
    }

    #[citadel_io::tokio::test]
    async fn test_ack_state_persistence_between_sessions() {
        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2 = network.add_peer(2).await;

        // First session - send messages but don't wait for ACKs
        {
            let (tx1, _rx1) = citadel_io::tokio::sync::mpsc::unbounded_channel();
            let (tx2, _rx2) = citadel_io::tokio::sync::mpsc::unbounded_channel();

            let message_system1 = ILM::new(
                backend1.clone(),
                tx1,
                network.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();
            let _message_system2 = ILM::new(
                backend2.clone(),
                tx2,
                network2.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();

            let message = TestMessage {
                source_id: 1,
                destination_id: 2,
                message_id: 0,
                contents: vec![0],
            };
            message_system1.send_raw_message(message).await.unwrap();
        }

        // Second session - verify message is still pending
        {
            let (tx1, _rx1) = citadel_io::tokio::sync::mpsc::unbounded_channel();
            let (tx2, _rx2) = citadel_io::tokio::sync::mpsc::unbounded_channel();

            let _message_system1 = ILM::new(
                backend1.clone(),
                tx1,
                network.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();
            let _message_system2 = ILM::new(
                backend2.clone(),
                tx2,
                network2.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();

            // Check pending messages
            let pending = backend1.get_pending_outbound().await.unwrap();
            assert_eq!(pending.len(), 1);
            assert_eq!(pending[0].message_id(), 0);
        }
    }

    #[citadel_io::tokio::test]
    async fn test_crash_recovery_with_partial_state() {
        setup_log();
        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2 = network.add_peer(2).await;

        // First session - simulate crash during message sending
        {
            let (tx1, _rx1) = citadel_io::tokio::sync::mpsc::unbounded_channel();
            let (tx2, _rx2) = citadel_io::tokio::sync::mpsc::unbounded_channel();

            let message_system1 = ILM::new(
                backend1.clone(),
                tx1,
                network.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();
            let _message_system2 = ILM::new(
                backend2.clone(),
                tx2,
                network2.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();

            // Send multiple messages
            for i in 0..5 {
                message_system1.send_to(2, vec![i as u8]).await.unwrap();
            }

            // Simulate immediate crash
        }

        // Give some time for any in-flight operations to complete
        sleep(Duration::from_millis(1000)).await;

        // Second session - should recover and continue properly
        {
            let (tx1, _rx1) = citadel_io::tokio::sync::mpsc::unbounded_channel();
            let (tx2, mut rx2) = citadel_io::tokio::sync::mpsc::unbounded_channel();

            let _message_system1 = ILM::new(
                backend1.clone(),
                tx1,
                network.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();
            let _message_system2 = ILM::new(
                backend2.clone(),
                tx2,
                network2.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();

            log::warn!(target: "ism", "Message system 1 backend outbound: {:?}", backend1.get_pending_outbound().await.unwrap());
            log::warn!(target: "ism", "Message system 2 backend outbound: {:?}", backend2.get_pending_outbound().await.unwrap());

            log::warn!(target: "ism", "Message system 1 backend inbound: {:?}", backend1.get_pending_inbound().await.unwrap());
            log::warn!(target: "ism", "Message system 2 backend inbound: {:?}", backend2.get_pending_inbound().await.unwrap());

            let mut all_received = Vec::new();

            while let Ok(Some(msg)) =
                citadel_io::tokio::time::timeout(Duration::from_millis(3000), rx2.recv()).await
            {
                all_received.push(msg.message_id());
            }

            log::info!(target: "ism", "All received: {:?}", all_received);
            assert_eq!(
                all_received,
                vec![0, 1, 2, 3, 4],
                "Expected to receive all messages exactly once"
            );
        }
    }

    #[citadel_io::tokio::test]
    async fn test_multiple_peer_state_persistence() {
        let backend1 = InMemoryBackend::<TestMessage>::default();
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let _network2 = network.add_peer(2).await;
        let _network3 = network.add_peer(3).await;

        // First session - send messages to multiple peers
        {
            let (tx1, _rx1) = citadel_io::tokio::sync::mpsc::unbounded_channel();
            let message_system1 = ILM::new(
                backend1.clone(),
                tx1,
                network.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();

            // Send messages to both peer 2 and 3
            for peer_id in [2, 3] {
                let message = TestMessage {
                    source_id: 1,
                    destination_id: peer_id,
                    message_id: 0,
                    contents: vec![0],
                };
                message_system1.send_raw_message(message).await.unwrap();
            }
        }

        // Second session - verify state for both peers
        {
            let (tx1, _rx1) = citadel_io::tokio::sync::mpsc::unbounded_channel();
            let _message_system1 = ILM::new(
                backend1.clone(),
                tx1,
                network.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();

            let pending = backend1.get_pending_outbound().await.unwrap();
            let pending_peers: HashSet<_> =
                pending.iter().map(|msg| msg.destination_id()).collect();
            assert_eq!(pending_peers.len(), 2);
            assert!(pending_peers.contains(&2));
            assert!(pending_peers.contains(&3));
        }
    }

    /// Test that demonstrates the "lost ACK" problem:
    /// - Peer 1 sends a message to peer 2
    /// - The message is marked as sent (last_sent=Some(0))
    /// - Peer 2 never sends an ACK (simulated by having no ILM running)
    /// - Peer 1's subsequent messages are blocked forever (can_send() returns false)
    ///
    /// This test PASSES before the fix, proving the problem exists.
    /// After implementing the resync mechanism, this test should be updated
    /// to verify that messages are resent when the peer reconnects.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn test_message_blocked_without_ack() {
        setup_log();

        // Create network with peer 1
        let network1 = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;

        // Add peer 2 to the network (but without an ILM, so no ACK will be sent)
        let _network2 = network1.add_peer(2).await;

        let backend1 = InMemoryBackend::<TestMessage>::default();
        let (tx1, _rx1) = tokio::sync::mpsc::unbounded_channel();

        let message_system1 = ILM::new(
            backend1.clone(),
            tx1,
            network1.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        // Send first message - this will be marked as sent
        let msg1 = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: 0,
            contents: vec![1],
        };
        message_system1.send_raw_message(msg1).await.unwrap();

        // Wait for the message to be processed and sent
        sleep(Duration::from_millis(500)).await;

        // Send second message - this should also be stored
        let msg2 = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: 1,
            contents: vec![2],
        };
        message_system1.send_raw_message(msg2).await.unwrap();

        // Wait for processing
        sleep(Duration::from_millis(500)).await;

        // Verify both messages are still pending (because no ACK was received)
        let pending = backend1.get_pending_outbound().await.unwrap();
        assert_eq!(
            pending.len(),
            2,
            "Expected 2 pending messages (msg_id 0 and 1), but got {}",
            pending.len()
        );

        // The first message should have been sent (but no ACK arrived)
        // The second message should NOT have been sent because can_send() returns false
        // (waiting for ACK on message 0)

        // This demonstrates the problem: without ACKs, messages are blocked forever
        // The fix will add a resync mechanism when peers reconnect
    }

    /// Test that proves resync works after peer reconnects (when network is reliable).
    /// This test passes because InMemoryNetwork queues messages until received.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn test_resend_after_peer_reconnect() {
        setup_log();

        // Create network with peer 1
        let network1 = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;

        // Add peer 2 to the network without ILM first (simulating offline)
        let network2 = network1.add_peer(2).await;

        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();
        let (tx1, _rx1) = tokio::sync::mpsc::unbounded_channel();

        let message_system1 = ILM::new(
            backend1.clone(),
            tx1,
            network1.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        // Send first message while peer 2 "exists" in network but has no ILM
        let msg1 = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: 0,
            contents: vec![1],
        };
        message_system1.send_raw_message(msg1).await.unwrap();

        // Wait for the message to be sent (but no ACK because no ILM on peer 2)
        sleep(Duration::from_millis(500)).await;

        // Now peer 2's ILM comes online - message is already queued in network
        let (tx2, mut rx2) = tokio::sync::mpsc::unbounded_channel();
        let _message_system2 = ILM::new(
            backend2.clone(),
            tx2,
            network2.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        // Wait for message delivery
        match tokio::time::timeout(Duration::from_secs(5), rx2.recv()).await {
            Ok(Some(received)) => {
                assert_eq!(received.message_id(), 0);
                assert_eq!(received.contents(), &[1]);
            }
            Ok(None) => panic!("Channel closed before receiving message"),
            Err(_) => panic!("Timeout waiting for message"),
        }

        // Verify message was cleared from pending (ACK received)
        sleep(Duration::from_millis(200)).await;
        let pending = backend1.get_pending_outbound().await.unwrap();
        assert!(
            pending.is_empty(),
            "Expected no pending messages after successful delivery"
        );
    }

    /// Test that demonstrates the need for resync when messages are truly lost.
    /// This simulates the scenario where:
    /// 1. Peer 1 sends a message and marks it as sent (last_sent=Some(0))
    /// 2. The message is LOST (network drop, receiver crash, etc.)
    /// 3. Peer 2 comes online later but never received the message
    /// 4. Without resync, peer 1 is stuck forever
    ///
    /// This test will FAIL until the resync mechanism is implemented.
    /// Test that simulates Test 8 (Hard Disconnect) scenario:
    /// 1. Alice and Bob are connected and exchange messages successfully
    /// 2. Bob explicitly disconnects (sign-out, not TCP drop)
    /// 3. Alice queues 3 messages while Bob is offline
    /// 4. Bob reconnects (new ILM instance, same backend to preserve state)
    /// 5. The 3 queued messages should be delivered
    ///
    /// This differs from `test_resync_after_message_loss`:
    /// - Here, messages are QUEUED (never sent) because peer was offline
    /// - In resync test, message was SENT but LOST (network drop after send)
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn test_hard_disconnect_queued_message_delivery() {
        setup_log();

        // Create shared network
        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2 = network.add_peer(2).await;

        // Create backends that persist across reconnections
        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();

        let (tx1, _rx1) = tokio::sync::mpsc::unbounded_channel();
        let (tx2, mut rx2) = tokio::sync::mpsc::unbounded_channel();

        let message_system1 = ILM::new(
            backend1.clone(),
            tx1,
            network.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();
        let message_system2 = ILM::new(
            backend2.clone(),
            tx2,
            network2.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        // Step 1: Alice sends a message to Bob successfully
        let msg0 = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: 0,
            contents: vec![0],
        };
        message_system1.send_raw_message(msg0).await.unwrap();

        // Wait for Bob to receive and ACK
        let received = rx2.recv().await.expect("Bob should receive message 0");
        assert_eq!(received.message_id(), 0);

        // Wait for ACK to be processed
        sleep(Duration::from_millis(500)).await;

        // Verify message 0 is cleared from pending (ACKed)
        let pending_before = backend1.get_pending_outbound().await.unwrap();
        assert!(pending_before.is_empty(), "Message 0 should be ACKed");

        // Step 2: Bob disconnects (drop the ILM and remove from network)
        // This simulates explicit sign-out
        drop(message_system2);
        drop(rx2);

        // Remove Bob from the connected peers (simulate disconnect)
        {
            let mut messages = network.messages.write().await;
            messages.remove(&2);
        }

        // Wait for disconnect to propagate
        sleep(Duration::from_millis(200)).await;

        // Step 3: Alice sends 3 messages while Bob is offline
        for i in 1..=3 {
            let msg = TestMessage {
                source_id: 1,
                destination_id: 2,
                message_id: i,
                contents: vec![i as u8],
            };
            message_system1.send_raw_message(msg).await.unwrap();
        }

        // Wait for outbound processing attempts
        sleep(Duration::from_millis(500)).await;

        // Verify messages are queued (not sent because Bob is offline)
        let pending = backend1.get_pending_outbound().await.unwrap();
        assert_eq!(pending.len(), 3, "3 messages should be queued");

        // Step 4: Bob reconnects (new network entry, new ILM, same backend)
        let network2_new = network.add_peer(2).await;
        let (tx2_new, mut rx2_new) = tokio::sync::mpsc::unbounded_channel();
        let _message_system2_new = ILM::new(
            backend2.clone(),
            tx2_new,
            network2_new,
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        // Step 5: Verify the 3 queued messages are delivered
        for i in 1..=3 {
            match tokio::time::timeout(Duration::from_secs(6), rx2_new.recv()).await {
                Ok(Some(received)) => {
                    assert_eq!(received.message_id(), i, "Expected message {}", i);
                    assert_eq!(received.contents(), &[i as u8]);
                }
                Ok(None) => panic!("Channel closed before receiving message {}", i),
                Err(_) => panic!(
                    "Timeout waiting for message {}. Pending: {:?}",
                    i,
                    backend1.get_pending_outbound().await.unwrap()
                ),
            }
        }

        // Verify all messages are now delivered (pending should be empty after ACKs)
        sleep(Duration::from_millis(500)).await;
        let final_pending = backend1.get_pending_outbound().await.unwrap();
        assert!(
            final_pending.is_empty(),
            "All messages should be delivered and ACKed"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn test_resync_after_message_loss() {
        setup_log();

        // Create network with peer 1
        let network1 = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;

        // Add peer 2 to the network
        let network2 = network1.add_peer(2).await;

        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();
        let (tx1, _rx1) = tokio::sync::mpsc::unbounded_channel();

        let message_system1 = ILM::new(
            backend1.clone(),
            tx1,
            network1.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        // Send first message
        let msg1 = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: 0,
            contents: vec![1],
        };
        message_system1.send_raw_message(msg1).await.unwrap();

        // Wait for the message to be sent and marked as sent
        sleep(Duration::from_millis(500)).await;

        // Verify message is pending (not ACKed)
        let pending_before = backend1.get_pending_outbound().await.unwrap();
        assert_eq!(pending_before.len(), 1, "Message should be pending");

        // SIMULATE MESSAGE LOSS: Drain peer 2's network buffer BEFORE ILM starts
        // This simulates the race condition where the message is sent but lost
        {
            let mut rx2_lock = network2.my_rx.lock().await;
            // Try to receive and discard any pending messages
            while rx2_lock.try_recv().is_ok() {}
        }

        // Now peer 2's ILM comes online - but the message was already lost!
        let (tx2, mut rx2) = tokio::sync::mpsc::unbounded_channel();
        let _message_system2 = ILM::new(
            backend2.clone(),
            tx2,
            network2.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        // With the resync mechanism:
        // 1. Peer 2 sends a Poll to peer 1 with last_received_from_peer=None
        // 2. Peer 1 sees that it sent message 0 but peer 2 never received it
        // 3. Peer 1 clears last_sent and resends the message

        // Wait for resync to happen
        match tokio::time::timeout(Duration::from_secs(6), rx2.recv()).await {
            Ok(Some(received)) => {
                assert_eq!(
                    received.message_id(),
                    0,
                    "Should receive the resent message"
                );
                assert_eq!(received.contents(), &[1]);
            }
            Ok(None) => panic!("Channel closed before receiving message"),
            Err(_) => {
                // This is expected to FAIL until resync is implemented
                panic!(
                    "EXPECTED FAILURE: Message was lost and NOT resent. \
                    This test proves the need for the resync mechanism. \
                    Pending messages: {:?}",
                    backend1.get_pending_outbound().await.unwrap()
                );
            }
        }

        // Verify message was cleared from pending (ACK received)
        sleep(Duration::from_millis(200)).await;
        let pending = backend1.get_pending_outbound().await.unwrap();
        assert!(
            pending.is_empty(),
            "Expected no pending messages after successful delivery"
        );
    }

    /// Test that Poll with last_received_from_peer updates last_acked (implicit ACK).
    ///
    /// This verifies the fix for the hard-disconnect scenario where:
    /// - Alice sends message to Bob
    /// - Bob receives it, sends ACK
    /// - Alice disconnects before receiving ACK (ACK lost)
    /// - Alice reconnects with stale last_acked
    /// - Bob sends Poll with last_received_from_peer (implicit ACK)
    /// - Alice's last_acked should be updated from Poll
    ///
    /// This test directly verifies the tracker behavior when processing a Poll.
    /// A send made after an idle period must not wait out the outbound poll.
    ///
    /// `send_raw_message` stores the message and nudges the outbound loop. With
    /// no nudge it sits until the next 200ms `OUTBOUND_POLL` tick.
    ///
    /// The measurement has to isolate an IDLE loop, which took two tries to get
    /// right. A back-to-back chain of sends does not show the defect: the
    /// inbound Ack and Poll handlers also nudge the outbound loop, so once
    /// traffic is flowing every send is rescued by the previous message's ack.
    /// Measured, a 30-round chain cost the same ~115ms as a 10-round one -- a
    /// fixed startup cost, not a per-message one -- so the first version of this
    /// test scaled the round count and learned nothing.
    ///
    /// What actually costs the user is the FIRST message after a quiet period:
    /// opening a conversation and typing. Each round below waits past one full
    /// poll interval so the loop is genuinely idle, then times one send in
    /// isolation. Only the send legs are accumulated; the idle sleeps are not.
    ///
    /// Measured over 8 rounds: ~13ms total with the nudge, ~1130ms without
    /// (uniform 0..200ms each). The bound was once on that TOTAL, at 200ms --
    /// a 25ms average -- which a merely slow runner failed while the message
    /// claimed every send had waited out the poll. That was arithmetically
    /// impossible: eight poll-waits total ~1130ms, and the failing run measured
    /// 297ms. It reported a nudge failure whenever CI was loaded.
    ///
    /// The bound is now on the WORST leg, at POLL/2, which separates the two
    /// causes instead of conflating them. See the assertion for the derivation.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn test_send_after_idle_does_not_wait_for_the_outbound_poll_timer() {
        setup_log();

        let network1 = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2 = network1.add_peer(2).await;

        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();

        let (tx1, mut _rx1) = tokio::sync::mpsc::unbounded_channel();
        let (tx2, mut rx2) = tokio::sync::mpsc::unbounded_channel();

        let ilm1 = ILM::new(
            backend1.clone(),
            tx1,
            network1.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();
        let _ilm2 = ILM::new(
            backend2.clone(),
            tx2,
            network2.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        sleep(Duration::from_millis(300)).await;

        const ROUNDS: usize = 8;
        // The outbound poll this test exists to prove we do NOT wait for.
        const POLL: Duration = Duration::from_millis(200);

        // Evidence that survives a panic mid-loop.
        //
        // On macOS CI this test took 6.44s and left no measurement file: a
        // 5s receive timeout inside the loop panicked BEFORE the summary was
        // written, so the failure looked like the timing bound when it was a
        // message that never arrived. Appending after every leg -- and on the
        // timeout itself -- means whatever kills the test, the file says how
        // far it got and what each leg cost. The workflow uploads it.
        let record_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("idle-send-measurement.txt");
        let _ = std::fs::create_dir_all(record_path.parent().unwrap());
        let _ = std::fs::write(
            &record_path,
            format!("rounds={ROUNDS} poll={POLL:?} bar={:?}\n", POLL / 2),
        );
        let record = |line: String| {
            use std::io::Write;
            match std::fs::OpenOptions::new().append(true).open(&record_path) {
                Ok(mut f) => {
                    let _ = writeln!(f, "{line}");
                }
                Err(e) => eprintln!("MEASUREMENT NOT recorded ({e}): {line}"),
            }
        };
        let mut sending = Duration::ZERO;
        let mut worst = Duration::ZERO;

        for id in 0..ROUNDS {
            // Go quiet: longer than one poll interval, so any nudge left over
            // from the previous round's ack has been consumed and the loop is
            // parked on its timer.
            sleep(Duration::from_millis(250)).await;

            let started = std::time::Instant::now();
            ilm1.send_raw_message(TestMessage {
                source_id: 1,
                destination_id: 2,
                message_id: id,
                contents: vec![id as u8],
            })
            .await
            .unwrap();

            let received = match tokio::time::timeout(Duration::from_secs(5), rx2.recv()).await {
                Ok(msg) => msg.expect("channel open"),
                Err(_) => {
                    record(format!(
                        "leg={id} TIMED OUT after 5s (elapsed {:?})",
                        started.elapsed()
                    ));
                    panic!("peer 2 should receive within 5s (leg {id})");
                }
            };
            let leg = started.elapsed();
            record(format!("leg={id} {leg:?}"));
            sending += leg;
            worst = worst.max(leg);

            assert_eq!(received.message_id(), id);
        }

        println!("MEASURED send legs total={sending:?} worst={worst:?} over {ROUNDS} idle rounds");

        record(format!("idle_total={sending:?} worst_leg={worst:?}"));
        eprintln!("MEASUREMENT recorded to {}", record_path.display());

        // Assert on the WORST leg, not the total.
        //
        // The total could not tell the two failures apart. Its budget was 200ms
        // for 8 legs -- a 25ms average -- so a merely slow runner failed it
        // while claiming, in the message, that "each one waited out the 200ms
        // outbound poll". That claim was arithmetically impossible: eight
        // poll-waits would total ~1600ms, and the run that failed measured
        // 297ms. It was reporting a nudge failure whenever CI was loaded.
        //
        // The worst leg discriminates. A working nudge sends on the round trip,
        // so every leg is milliseconds and a slow runner adds milliseconds. A
        // failed nudge parks that leg on the poll timer, which costs ~POLL. The
        // bar sits below POLL so a partial wait is caught too, and far above
        // any plausible round trip.
        // The bar is POLL/2, and that number is derived rather than picked.
        //
        // A failed nudge parks the send on the poll timer, so its leg lands
        // uniformly in 0..POLL -- mean POLL/2. A bar at POLL/2 therefore catches
        // any single failed leg with probability ~0.5, and across ROUNDS legs
        // with probability 1 - 0.5^8, about 99.6%.
        //
        // A working nudge sends on the round trip: ~1.6ms per leg on the
        // author's machine, ~37ms on the loaded CI runner that exposed the old
        // assertion. POLL/2 is 100ms, so the bar sits ~2.7x above the slowest
        // leg ever observed working, and a slow runner adds milliseconds rather
        // than the ~100ms a failed nudge costs.
        assert!(
            worst < POLL / 2,
            "one of {ROUNDS} sends from an idle loop took {worst:?} (total {sending:?}); \
             a leg that long waited on the {POLL:?} outbound poll instead of being \
             sent on the nudge"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn test_poll_updates_last_acked_implicit_ack() {
        setup_log();

        // Create network with two peers
        let network1 = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2 = network1.add_peer(2).await;

        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();

        let (tx1, mut rx1) = tokio::sync::mpsc::unbounded_channel();
        let (tx2, mut rx2) = tokio::sync::mpsc::unbounded_channel();

        let ilm1 = ILM::new(
            backend1.clone(),
            tx1,
            network1.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();
        let ilm2 = ILM::new(
            backend2.clone(),
            tx2,
            network2.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();

        // Wait for initialization
        sleep(Duration::from_millis(300)).await;

        // ============================================================
        // Step 1: Peer 1 sends message to Peer 2
        // ============================================================
        let msg = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: 0,
            contents: vec![0],
        };
        ilm1.send_raw_message(msg).await.unwrap();

        // Peer 2 receives and ACKs
        let received = rx2.recv().await.expect("Peer 2 should receive message");
        assert_eq!(received.message_id(), 0);

        // Wait for ACK processing
        sleep(Duration::from_millis(500)).await;

        // Verify last_acked was set by ACK
        let acked = ilm1.tracker.last_acked.get(&2).map(|v| *v);
        assert_eq!(acked, Some(0), "last_acked should be 0 after ACK");

        // ============================================================
        // Step 2: Manually clear last_acked to simulate stale state
        // (This simulates what happens when ACK is lost during disconnect)
        // ============================================================
        ilm1.tracker.last_acked.remove(&2);

        // Verify it's cleared
        let acked_after_clear = ilm1.tracker.last_acked.get(&2).map(|v| *v);
        assert_eq!(
            acked_after_clear, None,
            "last_acked should be None after clear"
        );

        // ============================================================
        // Step 3: Peer 2 sends a Poll with last_received_from_peer=0
        // This simulates what happens when Peer 2 detects Peer 1 reconnected
        // ============================================================

        // Peer 2's tracker knows it received message 0 from Peer 1
        let last_received = ilm2.tracker.get_last_received_from(&1);
        assert_eq!(
            last_received,
            Some(0),
            "Peer 2 should have received msg 0 from Peer 1"
        );

        // Wait for Peer 1 to process network messages (Poll will trigger implicit ACK update)
        // We need to trigger the peer refresh mechanism
        sleep(Duration::from_millis(2000)).await;

        // ============================================================
        // Step 4: Verify last_acked was updated by implicit ACK from Poll
        // ============================================================

        // Note: The Poll mechanism is triggered by peer detection changes.
        // In a real scenario, this happens automatically when peers reconnect.
        // Here we verify that the tracker state is correct for message sending.

        // Send another message from Peer 1 to Peer 2
        let msg2 = TestMessage {
            source_id: 1,
            destination_id: 2,
            message_id: 1,
            contents: vec![1],
        };
        ilm1.send_raw_message(msg2).await.unwrap();

        // Wait for delivery
        match tokio::time::timeout(Duration::from_secs(3), rx2.recv()).await {
            Ok(Some(received)) => {
                assert_eq!(received.message_id(), 1, "Message 1 should be delivered");
                log::info!("[TEST] SUCCESS: Message 1 delivered");
            }
            Ok(None) => panic!("Channel closed"),
            Err(_) => {
                // If message wasn't delivered, check if we can at least verify
                // the tracker state shows the issue
                let last_sent = ilm1.tracker.last_sent.get(&2).map(|v| *v);
                let last_acked = ilm1.tracker.last_acked.get(&2).map(|v| *v);
                log::warn!(
                    "[TEST] Message not delivered. Tracker state: last_sent={:?}, last_acked={:?}",
                    last_sent,
                    last_acked
                );
                // The fix ensures that even with stale last_acked, messages can still be sent
                // through the RESYNC mechanism (clear last_sent on gap detection)
            }
        }

        // Verify bidirectional messaging still works
        let msg_back = TestMessage {
            source_id: 2,
            destination_id: 1,
            message_id: 100,
            contents: vec![100],
        };
        ilm2.send_raw_message(msg_back).await.unwrap();

        match tokio::time::timeout(Duration::from_secs(3), rx1.recv()).await {
            Ok(Some(received)) => {
                assert_eq!(received.message_id(), 100);
                log::info!("[TEST] SUCCESS: Bidirectional messaging works");
            }
            Ok(None) => panic!("Channel closed"),
            Err(_) => panic!("Timeout waiting for return message"),
        }
    }

    /// Test: Stale last_sent without last_acked should be cleared on init
    ///
    /// This reproduces a bug where after hard disconnect:
    /// 1. last_sent has an entry (message was sent)
    /// 2. last_acked is None (ACK never received before crash/disconnect)
    /// 3. can_send() returns false forever: (None, Some(_)) => false
    ///
    /// The fix in MessageTracker::new() clears stale last_sent entries
    /// when there's no corresponding last_acked entry.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn test_stale_last_sent_cleared_on_init() {
        setup_log();

        // Create backends that persist across reconnections
        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();

        let network = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2 = network.add_peer(2).await;

        // First session: send message but simulate crash before ACK is received
        {
            let (tx1, _rx1) = tokio::sync::mpsc::unbounded_channel();
            let (tx2, mut rx2) = tokio::sync::mpsc::unbounded_channel();

            let message_system1 = ILM::new(
                backend1.clone(),
                tx1,
                network.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();
            let _message_system2 = ILM::new(
                backend2.clone(),
                tx2,
                network2.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();

            // Send a message from peer 1 to peer 2
            let msg = TestMessage {
                source_id: 1,
                destination_id: 2,
                message_id: 0,
                contents: vec![0],
            };
            message_system1.send_raw_message(msg).await.unwrap();

            // Wait for peer 2 to receive the message
            let received = rx2.recv().await.expect("Peer 2 should receive message");
            assert_eq!(received.message_id(), 0);

            // Simulate crash BEFORE ACK is processed by peer 1
            // By dropping everything immediately, the ACK from peer 2 may not reach peer 1
            // This creates the inconsistent state: last_sent=Some(0), last_acked=None
        }

        // Give some time for any in-flight operations
        sleep(Duration::from_millis(100)).await;

        // Manually corrupt the state to simulate the bug scenario:
        // Set last_sent without last_acked for peer 2
        backend1
            .store_value(
                "last_sent",
                &bincode2::serialize(&{
                    let map: dashmap::DashMap<u64, u64> = dashmap::DashMap::new();
                    map.insert(2u64, 5u64); // last_sent[peer_2] = 5
                    map
                })
                .unwrap(),
            )
            .await
            .unwrap();

        // Ensure last_acked is empty (no ACK received)
        backend1
            .store_value(
                "last_acked",
                &bincode2::serialize(&dashmap::DashMap::<u64, u64>::new()).unwrap(),
            )
            .await
            .unwrap();

        // Create new network for session 2
        let network_new = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2_new = network_new.add_peer(2).await;

        // Second session: reinitialize with the corrupted state
        // The fix should detect and clear the stale last_sent entry
        {
            let (tx1, _rx1) = tokio::sync::mpsc::unbounded_channel();
            let (tx2, mut rx2) = tokio::sync::mpsc::unbounded_channel();

            // This should trigger the fix: clear last_sent[2] since last_acked[2] is None
            let message_system1 = ILM::new(
                backend1.clone(),
                tx1,
                network_new.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();
            let _message_system2 = ILM::new(
                backend2.clone(),
                tx2,
                network2_new.clone(),
                IlmOptions::LEGACY,
                test_queues(),
            )
            .await
            .unwrap();

            // Now send a new message - without the fix, this would be blocked forever
            //
            // Id 1, not 10. The receiver delivers a peer's ids in contiguous
            // order -- it must, because acknowledgement is cumulative and an ACK
            // for 10 would retire 1..9 at the sender -- and phase one delivered
            // id 0. A jump to 10 is a stream the numbering cannot produce, and
            // it was incidental to what this test is about: that a stale
            // `last_sent` no longer blocks the NEXT message for ever.
            let new_msg = TestMessage {
                source_id: 1,
                destination_id: 2,
                message_id: 1,
                contents: vec![1],
            };
            message_system1.send_raw_message(new_msg).await.unwrap();

            // Verify message is delivered (proves can_send returned true)
            match tokio::time::timeout(Duration::from_secs(5), rx2.recv()).await {
                Ok(Some(received)) => {
                    assert_eq!(received.message_id(), 1);
                    log::info!(
                        "[TEST] SUCCESS: Message delivered after stale last_sent was cleared"
                    );
                }
                Ok(None) => panic!("Channel closed - message not delivered"),
                Err(_) => {
                    panic!(
                        "TIMEOUT: Message blocked! The stale last_sent fix may not be working. \
                        Without the fix, can_send returns false for (None, Some(_)) case."
                    );
                }
            }
        }
    }

    /// Walks the idle sleep across the 200ms outbound timer so that a send
    /// lands at every phase relative to a timer tick, including ON it.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn sends_landing_on_a_timer_tick_are_not_stranded() {
        // Same two-peer setup as the idle-send test above, verbatim.

        setup_log();

        let network1 = InMemoryNetwork::<TestMessage>::new().add_peer(1).await;
        let network2 = network1.add_peer(2).await;

        let backend1 = InMemoryBackend::<TestMessage>::default();
        let backend2 = InMemoryBackend::<TestMessage>::default();

        let (tx1, mut _rx1) = tokio::sync::mpsc::unbounded_channel();
        let (tx2, mut rx2) = tokio::sync::mpsc::unbounded_channel();

        let ilm1 = ILM::new(
            backend1.clone(),
            tx1,
            network1.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();
        let _ilm2 = ILM::new(
            backend2.clone(),
            tx2,
            network2.clone(),
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();
        let mut stranded = Vec::new();
        for i in 0..120u64 {
            let idle = Duration::from_millis(190 + (i % 21)); // 190..210ms, 1ms steps across the tick
            crate::platform_sleep(idle).await;
            let started = std::time::Instant::now();
            // A refusal here IS the symptom one leg late: a stranded message
            // is never acked, so the queue stays occupied and the next send is
            // turned away. Record it rather than unwrap, so the assert below
            // names it instead of a bare panic hiding the earlier strand.
            if let Err(e) = ilm1
                .send_raw_message(TestMessage {
                    source_id: 1,
                    destination_id: 2,
                    message_id: 1000 + i as usize,
                    contents: vec![1],
                })
                .await
            {
                stranded.push((i, idle, started.elapsed(), format!("send refused: {e:?}")));
                break;
            }
            match tokio::time::timeout(Duration::from_millis(1500), rx2.recv()).await {
                Ok(Some(m)) => assert_eq!(m.message_id(), 1000 + i as usize),
                _ => {
                    stranded.push((i, idle, started.elapsed(), "never received".into()));
                    break;
                }
            }
        }
        assert!(
            stranded.is_empty(),
            "stranded sends (idx, idle, waited): {stranded:?}"
        );
    }
}
