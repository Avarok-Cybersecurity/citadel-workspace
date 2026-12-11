//! What every `Forwarder` must do: hand an envelope to a device that is
//! reachable, and store it in the device's mailbox when it is not (M5).

use super::mailbox::envelope;
use crate::ids::{Cursor, DeviceId};
use crate::link::FrameLink;
use crate::path::{ForwardOutcome, Forwarder, Held, Mailbox};

/// `to` is connected through `recipient`: the envelope arrives there, whole.
pub async fn forwards_live<F: Forwarder, L: FrameLink>(
    sender: &mut F,
    from: DeviceId,
    to: DeviceId,
    recipient: &mut L,
) {
    let env = envelope(from, to, 41, None);
    let outcome = sender.forward(to, env.clone()).await.expect("forward");
    assert_eq!(outcome, ForwardOutcome::Forwarded);
    assert_eq!(recipient.recv().await.expect("recv"), env.to_frame());
}

/// `to` is offline: the envelope is stored, and `to`'s mailbox (reached once
/// it is back, through `reconnect`) holds it at the cursor the forwarder named.
pub async fn stores_for_offline<F: Forwarder, M: Mailbox>(
    sender: &mut F,
    from: DeviceId,
    to: DeviceId,
    reconnect: impl FnOnce() -> M,
) {
    let env = envelope(from, to, 42, None);
    let outcome = sender.forward(to, env.clone()).await.expect("forward");
    let ForwardOutcome::Stored(deposit) = outcome else {
        panic!("an offline device was forwarded to: {outcome:?}");
    };
    assert_eq!(deposit.pointer.device, to);
    let mut mailbox = reconnect();
    let held = mailbox.take(Cursor(0), 16).await.expect("take");
    assert_eq!(held.0, [(deposit.pointer.cursor, Held::Envelope(env))]);
}
