//! An agent can end at any moment: a reload, an update, a crash, a power cut. Whichever of its
//! writes was the last, everything it had accepted is delivered after a restart, and so is what
//! is sent next.
//!
//! The number of a message used to be saved before the message. An end between the two left a
//! number no message would ever carry, and the peer, which delivers in order, waited for it for
//! good: every later message arrived, was held, and was never shown.

mod support;

use futures::future::join_all;
use intersession_layer_messaging::testing::{Address, InMemoryBackend};
use std::time::Duration;
use support::accounts::{drain, receive, World};
use support::eventually;
use support::mortal::Mortal;

const ALICE: Address = Address { cid: 1, device: 0 };
const PHONE: Address = Address { cid: 2, device: 0 };
const LAPTOP: Address = Address { cid: 2, device: 1 };
/// Sent by the restarted agent.
const AFTER: u8 = 9;
/// What the phone sends is numbered from here. Its account's laptop gets a copy.
const FROM_THE_PHONE: u8 = 100;
/// Comfortably past a retransmission and the notice that goes with it.
const PATIENCE: Duration = Duration::from_secs(20);
/// More writes than the whole exchange makes.
const PLENTY: usize = 10_000;

struct Outcome {
    /// What `send_to_account` accepted before the end, and `AFTER`.
    accepted: Vec<u8>,
    phone: Vec<u8>,
    laptop: Vec<u8>,
    /// What the phone sent to Alice, as her application was handed it over both her lives.
    alice: Vec<u8>,
    died: bool,
}

/// Alice exchanges messages with an account of two devices, her agent ending at her `writes`-th
/// write; she starts again on the same store and sends one more.
async fn ends_after(writes: usize) -> Outcome {
    let (world, _reports) = World::new(&[ALICE, PHONE, LAPTOP]);
    let (phone, mut phone_app) = world.node(PHONE, &InMemoryBackend::new()).await;
    let (_laptop, mut laptop_app) = world.node(LAPTOP, &InMemoryBackend::new()).await;
    let disk = InMemoryBackend::new();
    let store = Mortal::new(&disk, writes);
    let (mut accepted, mut first_app) = (Vec::new(), None);

    let life = async {
        let (agent, app) = world.node(ALICE, &store).await;
        first_app = Some(app);
        for byte in 1..=3u8 {
            let sent = agent.send_to_account(PHONE.cid, vec![byte], None).await;
            accepted.extend(sent.is_ok().then_some(byte));
        }
        // Until the end comes, or there is nothing left to write.
        eventually(Duration::from_secs(3), || async { store.is_dead() }).await;
    };
    let phones_turn = async {
        for byte in 1..=3u8 {
            phone
                .send_to_account(ALICE.cid, vec![FROM_THE_PHONE + byte], None)
                .await
                .expect("the phone sends");
        }
    };
    let _ = futures::join!(
        citadel_io::tokio::time::timeout(Duration::from_secs(5), life),
        phones_turn
    );
    let mut alice = match first_app.as_mut() {
        Some(app) => drain(app, Duration::from_millis(50)).await,
        None => Vec::new(),
    };

    let (agent, mut app) = world.node(ALICE, &disk).await;
    agent
        .send_to_account(PHONE.cid, vec![AFTER], None)
        .await
        .expect("the restarted agent sends");
    accepted.push(AFTER);
    let (phone_got, laptop_got) =
        futures::join!(until_after(&mut phone_app), until_after(&mut laptop_app));
    alice.extend(drain(&mut app, Duration::from_secs(2)).await);
    Outcome {
        accepted,
        phone: phone_got,
        laptop: laptop_got,
        alice,
        died: store.is_dead(),
    }
}

async fn until_after(app: &mut support::accounts::Inbox) -> Vec<u8> {
    let mut got = Vec::new();
    let _ = citadel_io::tokio::time::timeout(PATIENCE, async {
        while !got.contains(&AFTER) {
            got.extend(receive(app, 1, PATIENCE).await);
        }
    })
    .await;
    got.retain(|byte| *byte < FROM_THE_PHONE);
    got
}

/// In order, each once.
fn ascending(got: &[u8]) -> bool {
    got.windows(2).all(|pair| pair[0] < pair[1])
}

#[citadel_io::tokio::test]
async fn whichever_write_was_the_last_nothing_accepted_is_lost() {
    // How many writes the exchange makes varies by a few with timing; go past it.
    let mut wrong = Vec::new();
    let mut ends = 0;
    for batch in (0..120usize).collect::<Vec<_>>().chunks(40) {
        let outcomes = join_all(batch.iter().map(|writes| ends_after(*writes))).await;
        for (writes, o) in batch.iter().zip(outcomes) {
            ends += usize::from(o.died);
            for (device, got) in [("phone", &o.phone), ("laptop", &o.laptop)] {
                if !o.accepted.iter().all(|byte| got.contains(byte)) || !ascending(got) {
                    wrong.push(format!(
                        "ended at write {writes}: accepted {:?}, the {device} got {got:?}",
                        o.accepted
                    ));
                }
            }
            // The peer still holds what Alice never acknowledged. Handed over and not yet
            // recorded, a message comes once more: the layer above knows it by its own id.
            let mut seen = o.alice.clone();
            seen.dedup();
            if seen != [101, 102, 103] {
                wrong.push(format!("ended at write {writes}: Alice got {:?}", o.alice));
            }
        }
    }
    assert!(ends > 20, "the agent ended early only {ends} times");
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[citadel_io::tokio::test]
async fn an_agent_that_never_ends_delivers_everything_once() {
    let o = ends_after(PLENTY).await;
    assert!(!o.died);
    assert_eq!(o.phone, vec![1, 2, 3, AFTER]);
    assert_eq!(o.laptop, vec![1, 2, 3, AFTER]);
    assert_eq!(o.alice, vec![101, 102, 103]);
}
