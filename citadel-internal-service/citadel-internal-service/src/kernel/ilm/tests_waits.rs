//! The rig's two waits: for a delivery, and for ILM to take a message (tests.rs).

use super::*;

pub(super) async fn next(rx: &mut UnboundedReceiver<MessageNotification>) -> MessageNotification {
    citadel_io::time::timeout(PATIENCE, rx.recv())
        .await
        .expect("nothing was delivered in time")
        .expect("delivery channel open")
}

pub(super) async fn send(host: &registry::IlmHost, to: u64, body: &[u8]) {
    host.send(
        to,
        Uuid::new_v4(),
        body.to_vec(),
        SecurityLevel::Standard,
        None,
    )
    .await
    .expect("ILM accepts the message");
}
