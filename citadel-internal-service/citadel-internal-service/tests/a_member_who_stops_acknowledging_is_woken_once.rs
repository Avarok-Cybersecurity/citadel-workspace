//! A member who signed out is pushed once for a message, end to end over the real SDK: two agents
//! running the shipped messenger and hosted ILM on a server hosting the mailbox. Bob signs out,
//! Alice writes him a chat message, and no live link reaches his device. Since 0.15.24 the message
//! itself is deposited in his device mailbox (ilm/peer_mailbox.rs) -- the deposit the server's
//! notifier turns into a push -- and no wake is deposited on top of it, however long it waits
//! (wake_io.rs). Bob signs back in: his agent takes the message from the mailbox, and Alice's
//! outbox empties as he acknowledges it. (A wake is for a link that looks alive to a device that
//! stopped answering: ilm/wake_tests.rs.)
//!
//! Controls: route an unlinked peer's frames to `Hold` (peer_mailbox.rs) → nothing is deposited;
//! drop the `held_by_mailbox` filter (wake_io.rs) → a wake lands beside the message; don't take
//! peers' deposits (own_sync.rs) → the message stays in Bob's box and Alice's outbox never empties.

use crate::agent_mailbox::*;
use crate::identity::p2p::*;
use crate::mailbox_support::Svc;
use crate::support;

use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, SecurityLevel,
};
use citadel_multipath::path::Held;
use citadel_multipath::server::MailboxStore;
use citadel_multipath::{Cid, Cursor, DeviceId};
use std::error::Error;
use std::time::Duration;
use uuid::Uuid;

/// The agent's wait before waking (ilm/wake.rs), its look interval, and slack for the SDK.
pub(crate) const WAKE_DUE: Duration = Duration::from_secs(15 + 5 + 10);
pub(crate) const SETTLE: Duration = Duration::from_secs(20);

/// Chat messages as the UI encodes them (tests/fixtures/p2p_commands, written by its encoder).
pub(crate) const HELLO: &[u8] = include_bytes!("fixtures/p2p_commands/message-full.cbor");
const WHILE_ASLEEP: &[u8] = include_bytes!("fixtures/p2p_commands/message-long.cbor");

pub(crate) fn device(cid: u64, device_hex: &str) -> Result<DeviceId, Box<dyn Error>> {
    let mut device = [0u8; 16];
    for (i, byte) in device.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&device_hex[2 * i..2 * i + 2], 16)?;
    }
    Ok(DeviceId {
        cid: Cid(cid),
        device,
    })
}

pub(crate) async fn send_reliable(
    from: &mut End,
    to: u64,
    body: &[u8],
) -> Result<(), Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    let request = InternalServiceRequest::SendReliable {
        request_id,
        cid: from.cid,
        peer_cid: to,
        message: body.to_vec(),
        security_level: SecurityLevel::Standard,
        compression_hint: None,
    };
    common::send(&mut from.sink, request).await?;
    let answer = support::expect(&mut from.stream, |r| {
        (r.request_id() == Some(&request_id)).then_some(r)
    })
    .await?;
    match answer {
        InternalServiceResponse::SendReliableAccepted(_) => Ok(()),
        other => Err(format!("the agent's ILM refused the message: {other:?}").into()),
    }
}

/// How many items wait in `device`'s mailbox on the server.
pub(crate) async fn in_box(svc: &Svc, device: DeviceId) -> Result<usize, Box<dyn Error>> {
    let held = svc.store.take(device, Cursor(0), 64).await;
    Ok(held.map_err(|e| format!("{e:?}"))?.0.len())
}

/// How many items waiting in `device`'s mailbox woke it: the ones whose kind the server pushes for
/// (`Kind::wakes_its_device`). An ack the sender's messenger left for it is held, not pushed.
pub(crate) async fn woken_by_box(svc: &Svc, device: DeviceId) -> Result<usize, Box<dyn Error>> {
    let held = svc.store.take(device, Cursor(0), 64).await;
    let held = held.map_err(|e| format!("{e:?}"))?.0;
    Ok(held
        .iter()
        .filter(
            |(_, item)| matches!(item, Held::Envelope(env) if env.header.kind.wakes_its_device()),
        )
        .count())
}

/// Polls `device`'s mailbox until it holds `count` items, for at most `within`.
pub(crate) async fn until_held(
    svc: &Svc,
    device: DeviceId,
    count: usize,
    within: Duration,
) -> Result<(), Box<dyn Error>> {
    let deadline = tokio::time::Instant::now() + within;
    loop {
        let held = in_box(svc, device).await?;
        if held == count {
            return Ok(());
        }
        if tokio::time::Instant::now() > deadline {
            return Err(
                format!("{held} item(s) in the mailbox after {within:?}, not {count}").into(),
            );
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 8)]
async fn a_member_who_signed_out_is_pushed_once_by_the_held_message_and_takes_it_when_back(
) -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let (server, svc) = spawn_mailbox_server().await?;
    let (agent_a, _a) = spawn_messenger_agent(&support::temp_store(), &Kept::fresh()).await?;
    let (agent_b, _b) = spawn_messenger_agent(&support::temp_store(), &Kept::fresh()).await?;
    let mut alice = end_at(agent_a).await?;
    alice.cid = support::register(&mut alice.sink, &mut alice.stream, &server, "alice").await??;
    let mut bob = end_at(agent_b).await?;
    bob.cid = support::register(&mut bob.sink, &mut bob.stream, &server, "bob").await??;
    peer_register(&mut alice, &mut bob).await?;
    let [at_alice, at_bob] = connect(&mut alice, &mut bob).await?;
    assert!(
        at_alice.is_ok() && at_bob.is_ok(),
        "{at_alice:?} {at_bob:?}"
    );
    let phone = state(&mut bob).await?.map_err(|f| format!("{f:?}"))?.device;
    let phone = device(phone.cid, &phone.device_hex)?;

    // They have talked before: Alice's agent knows Bob's device from their link.
    send_reliable(&mut alice, bob.cid, HELLO).await?;
    tokio::time::sleep(Duration::from_secs(2)).await;
    // Bob's phone is suspended: signed out, so nothing he receives is acknowledged.
    crate::identity::disconnect(&mut bob.sink, &mut bob.stream, bob.cid).await?;
    send_reliable(&mut alice, bob.cid, WHILE_ASLEEP).await?;
    // The server holds the message itself for his device.
    until_held(&svc, phone, 1, SETTLE).await?;
    tokio::time::sleep(WAKE_DUE).await;
    assert_eq!(
        in_box(&svc, phone).await?,
        1,
        "woken on top of the message the server holds"
    );

    // Bob is back: his agent takes the message from his mailbox; Alice hears that it arrived.
    bob.cid =
        support::sign_in_after_restart(&mut bob.sink, &mut bob.stream, &server, "bob").await?;
    until_held(&svc, phone, 0, SETTLE).await?;
    let deadline = tokio::time::Instant::now() + SETTLE;
    loop {
        let pending = state(&mut alice)
            .await?
            .map_err(|f| format!("{f:?}"))?
            .pending;
        if pending == 0 {
            return Ok(());
        }
        if tokio::time::Instant::now() > deadline {
            return Err(format!("Alice still holds {pending} copy(ies) Bob let go of").into());
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
}
