//! An account's own devices: what one device sends to a peer reaches the account's other
//! devices too, over the account's mailbox, as a message the account sent.

use super::mailbox::FakeMailbox;
use super::*;

const PHONE: DeviceId = [2; 16];

/// Alice's laptop, linked to Bob, and Bob. The laptop shares Alice's mailbox with `mailbox`'s
/// other devices.
fn laptop_and_bob(mailbox: &Arc<FakeMailbox>) -> (Account, Account) {
    let laptop = device(ALICE, BOB, FIRST_DEVICE, mailbox.clone());
    let bob = account(BOB, ALICE);
    *laptop.io.peer_registry.lock() = Arc::downgrade(&bob.registry);
    *bob.io.peer_registry.lock() = Arc::downgrade(&laptop.registry);
    (laptop, bob)
}

/// Until the laptop's stored roster lists exactly `devices` as Alice's other devices.
async fn own_listing_becomes(laptop: &Account, devices: &[DeviceId]) -> bool {
    let want: std::collections::BTreeSet<DeviceId> = devices.iter().copied().collect();
    for _ in 0..150 {
        let key = format!("ilm_rosters-{ALICE}");
        let stored = laptop.io.store.lock().get(&key).cloned();
        let rosters: Option<HashMap<u64, super::roster::Roster>> =
            stored.and_then(|bytes| bincode2::deserialize(&bytes).ok());
        let listed = rosters.and_then(|mut r| r.remove(&ALICE)?.listed);
        if listed.as_ref() == Some(&want) {
            return true;
        }
        citadel_io::time::sleep(Duration::from_millis(20)).await;
    }
    false
}

/// Alice's phone: no link to Bob, only her mailbox.
fn phone(mailbox: &Arc<FakeMailbox>) -> Account {
    device(ALICE, BOB, PHONE, mailbox.clone())
}

/// Controls, each failing this test:
/// - name no account in the deposit (`about: None` in transport.rs) → the copy reads as one to
///   Alice herself;
/// - make `local_id` the first device → the phone passes over every frame meant for it;
/// - have `AgentDelivery` hand an own copy to `deliver` → it reads as a message to Alice.
#[tokio::test]
async fn what_one_device_sends_reaches_the_others_once_in_order_as_sent() {
    let mailbox = Arc::new(FakeMailbox::default());
    let (laptop, mut bob) = laptop_and_bob(&mailbox);
    let mut phone = phone(&mailbox);
    let (l, _b, _p) = (host(&laptop).await, host(&bob).await, host(&phone).await);

    for body in [b"one".as_slice(), b"two", b"three"] {
        send(&l, BOB, body).await;
    }
    for expected in [b"one".as_slice(), b"two", b"three"] {
        assert_eq!(next(&mut bob.delivered).await.message, expected);
        let copy = next(&mut phone.own_copies).await;
        assert_eq!(copy.message, expected, "out of order or altered");
        assert_eq!(
            (copy.cid, copy.peer_cid),
            (ALICE, BOB),
            "not recorded as sent to Bob"
        );
    }
    assert!(
        citadel_io::time::timeout(Duration::from_millis(1500), phone.own_copies.recv())
            .await
            .is_err(),
        "a copy arrived twice"
    );
    assert!(
        phone.delivered.try_recv().is_err(),
        "a copy was taken for a message to Alice"
    );
}

/// A device enrolled while a message still waits for Bob gets its copy once the laptop next
/// fetches its own listing. Control: have the roster task never fetch an account again
/// (`fetched.clear()` removed in roster_io.rs) → the phone gets nothing.
#[tokio::test]
async fn a_device_added_later_gets_what_is_still_waiting() {
    let mailbox = Arc::new(FakeMailbox::default());
    let (laptop, bob) = laptop_and_bob(&mailbox);
    let l = host(&laptop).await;
    host(&bob).await;
    bob.io.accepts.store(false, Ordering::SeqCst);
    send(&l, BOB, b"while bob is away").await;
    // The laptop has fetched its own listing, which names no other device yet.
    assert!(
        own_listing_becomes(&laptop, &[]).await,
        "precondition: the laptop never fetched its own listing"
    );

    let mut phone = phone(&mailbox);
    host(&phone).await;
    let copy = next(&mut phone.own_copies).await;
    assert_eq!(copy.message, b"while bob is away");
}

/// What the laptop learned about its conversation with Bob reaches the phone, about Bob, and
/// never Bob. Control: have `IlmHost::to_own_devices` send to Bob's account → Bob receives it.
#[tokio::test]
async fn a_status_for_the_other_devices_reaches_them_and_not_the_peer() {
    let mailbox = Arc::new(FakeMailbox::default());
    let (laptop, mut bob) = laptop_and_bob(&mailbox);
    let mut phone = phone(&mailbox);
    let (l, _b, _p) = (host(&laptop).await, host(&bob).await, host(&phone).await);

    l.to_own_devices(BOB, b"delivered".to_vec())
        .await
        .expect("ILM takes it");
    let copy = next(&mut phone.own_copies).await;
    assert_eq!(
        (copy.message.as_slice(), copy.peer_cid),
        (b"delivered".as_slice(), BOB)
    );
    assert!(
        citadel_io::time::timeout(Duration::from_millis(1500), bob.delivered.recv())
            .await
            .is_err(),
        "the peer was sent what was for the account's own devices"
    );
}

/// The laptop's roster is fetched again only on the hour here: only an event can teach it.
const NO_TIMER: registry::Pacing = registry::Pacing {
    roster_refresh: Duration::from_secs(3600),
    own_sync: Duration::from_millis(50),
    start_limit: Duration::from_secs(2),
    replacement_wait: Duration::from_secs(2),
};

/// Alice's laptop, with the roster timer out of reach, linked to Bob, and Bob, who is away.
async fn laptop_without_timer(
    mailbox: &Arc<FakeMailbox>,
) -> (Account, Arc<registry::IlmHost>, Account) {
    let mut laptop = device(ALICE, BOB, FIRST_DEVICE, mailbox.clone());
    laptop.registry = Arc::new(IlmRegistry::new(NO_TIMER));
    let bob = account(BOB, ALICE);
    *laptop.io.peer_registry.lock() = Arc::downgrade(&bob.registry);
    *bob.io.peer_registry.lock() = Arc::downgrade(&laptop.registry);
    let l = host(&laptop).await;
    host(&bob).await;
    bob.io.accepts.store(false, Ordering::SeqCst);
    (laptop, l, bob)
}

/// Approving a device makes the laptop look for it until it lists itself. Control: make
/// `own_device_approved` do nothing → the phone gets nothing within the test.
#[tokio::test]
async fn a_device_this_one_approved_is_learned_without_waiting_for_the_timer() {
    let mailbox = Arc::new(FakeMailbox::default());
    let (laptop, l, _bob) = laptop_without_timer(&mailbox).await;
    send(&l, BOB, b"while bob is away").await;
    assert!(own_listing_becomes(&laptop, &[]).await, "precondition");

    l.own_device_approved();
    let mut phone = phone(&mailbox);
    host(&phone).await;
    assert_eq!(
        next(&mut phone.own_copies).await.message,
        b"while bob is away"
    );
}

/// A device enrolled elsewhere first reaches this one through the mailbox. Control: drop the
/// `rosters.changed` call in own_sync.rs → the phone gets nothing within the test.
#[tokio::test]
async fn a_device_enrolled_elsewhere_is_learned_when_it_first_reaches_this_one() {
    const TABLET: DeviceId = [3; 16];
    let mailbox = Arc::new(FakeMailbox::default());
    mailbox.enrol(TABLET);
    let (laptop, l, _bob) = laptop_without_timer(&mailbox).await;
    send(&l, BOB, b"while bob is away").await;
    assert!(
        own_listing_becomes(&laptop, &[TABLET]).await,
        "precondition"
    );

    let mut phone = phone(&mailbox);
    host(&phone).await;
    assert_eq!(
        next(&mut phone.own_copies).await.message,
        b"while bob is away"
    );
}

/// Control: make `own_device_revoked` do nothing → the laptop still lists the tablet.
#[tokio::test]
async fn a_device_this_one_revoked_leaves_the_roster_at_once() {
    const TABLET: DeviceId = [3; 16];
    let mailbox = Arc::new(FakeMailbox::default());
    mailbox.enrol(TABLET);
    let (laptop, l, _bob) = laptop_without_timer(&mailbox).await;
    send(&l, BOB, b"while bob is away").await;
    assert!(
        own_listing_becomes(&laptop, &[TABLET]).await,
        "precondition"
    );

    mailbox.remove(TABLET);
    l.own_device_revoked();
    assert!(
        own_listing_becomes(&laptop, &[]).await,
        "the revoked tablet is still listed"
    );
}

#[path = "tests_notice.rs"]
mod notice;

#[path = "tests_roster_store.rs"]
mod roster_store;
