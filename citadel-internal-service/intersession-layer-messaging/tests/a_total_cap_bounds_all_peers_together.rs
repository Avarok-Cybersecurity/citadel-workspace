//! The outbound queue is capped per peer AND in total.
//!
//! A per-peer cap alone let many slow peers together grow the store without
//! bound. Each refusal says which cap refused it and consumes no id.

use intersession_layer_messaging::testing::{
    test_queues, InMemoryBackend, InMemoryNetwork, TestMessage,
};
use intersession_layer_messaging::{
    IlmOptions, NetworkError, QueueLimitKind, QueueLimits, Queues, ILM,
};
use std::sync::Arc;
use std::time::Duration;

const LOCAL: usize = 0;
const HOUR: Duration = Duration::from_secs(3600);

fn kind_of(result: Result<(), NetworkError<TestMessage>>) -> Option<QueueLimitKind> {
    match result {
        Err(NetworkError::QueueFull { limit, .. }) => Some(limit),
        Ok(()) => None,
        Err(other) => panic!("refused for the wrong reason: {other:?}"),
    }
}

#[citadel_io::tokio::test]
async fn sends_are_refused_at_the_per_peer_and_the_total_cap() {
    let (acknowledged, _reports) =
        citadel_io::tokio::sync::mpsc::unbounded_channel::<(usize, Vec<TestMessage>)>();
    let queues = Queues {
        limits: QueueLimits::new(3, 4, HOUR).expect("limits"),
        on_acknowledged: Arc::new(acknowledged),
        ..test_queues()
    };
    let backend = InMemoryBackend::<TestMessage>::new();
    // No peer is on the network, so nothing ever drains.
    let network = InMemoryNetwork::<TestMessage>::new().add_peer(LOCAL).await;
    let (tx, _rx) = citadel_io::tokio::sync::mpsc::unbounded_channel::<TestMessage>();
    let ilm = ILM::new(backend, tx, network, IlmOptions::LEGACY, queues)
        .await
        .expect("ILM");

    for _ in 0..3 {
        assert_eq!(kind_of(ilm.send_to(7, vec![1]).await), None);
    }
    assert_eq!(
        kind_of(ilm.send_to(7, vec![1]).await),
        Some(QueueLimitKind::PerPeer)
    );
    assert_eq!(kind_of(ilm.send_to(8, vec![1]).await), None);
    assert_eq!(
        kind_of(ilm.send_to(9, vec![1]).await),
        Some(QueueLimitKind::Total),
        "a fifth message across three peers passed a total cap of four"
    );
    assert_eq!(
        ilm.peek_next_id_for_tests(9),
        0,
        "the refused send consumed an id"
    );
}
