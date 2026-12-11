//! The server's listing notices (listing_notice.rs): the account's rosters fetch the named
//! listing at once, a peer's and the account's own alike, and a new session fetches them all.
//! The roster timer is out of reach throughout (`NO_TIMER`): only the notice can teach them.

use super::*;
use crate::kernel::ilm::channel::AgentChannel;
use citadel_internal_service_connector::messenger::PeerAddress;
use citadel_multipath::server::ListingChanged;
use citadel_multipath::Cid;
use intersession_layer_messaging::MessageMetadata;

const BOB_TABLET: DeviceId = [4; 16];
const CAROL: u64 = 3003;

fn notice(cid: u64) -> Vec<u8> {
    ListingChanged { cid: Cid(cid) }.encode()
}

/// The messages the laptop's ILM still queues for `device` of account `cid`.
async fn queued_for(laptop: &Account, cid: u64, device: DeviceId) -> usize {
    let io: Arc<dyn HostIo> = laptop.io.clone();
    let backend = CitadelWorkspaceBackend::with_channel(ALICE, AgentChannel::new(io));
    let pending = backend.get_pending_outbound().await.expect("the store");
    let to = PeerAddress::new(cid, device);
    pending.iter().filter(|m| m.destination_id() == to).count()
}

async fn until_queued(laptop: &Account, cid: u64, device: DeviceId, want: usize) -> bool {
    for _ in 0..150 {
        if queued_for(laptop, cid, device).await == want {
            return true;
        }
        citadel_io::time::sleep(Duration::from_millis(20)).await;
    }
    false
}

/// Bob has a phone and a tablet; the laptop queues a message for both while Bob is away.
async fn queued_for_bobs_tablet(mailbox: &Arc<FakeMailbox>) -> (Account, Account) {
    mailbox.list_peer(BOB, &[FIRST_DEVICE, BOB_TABLET]);
    let (laptop, l, bob) = laptop_without_timer(mailbox).await;
    send(&l, BOB, b"while bob is away").await;
    assert!(
        until_queued(&laptop, BOB, BOB_TABLET, 1).await,
        "precondition"
    );
    (laptop, bob)
}

/// Control: make `Rosters::listing_changed` do nothing → the tablet's copy stays queued.
#[tokio::test]
async fn a_peers_revoked_device_loses_its_queued_copy_when_the_server_says_so() {
    let mailbox = Arc::new(FakeMailbox::default());
    let (laptop, _bob) = queued_for_bobs_tablet(&mailbox).await;

    mailbox.list_peer(BOB, &[FIRST_DEVICE]);
    let pass_on = laptop.registry.on_server_frame(ALICE, &notice(BOB));
    assert!(!pass_on, "a notice is not the windows'");
    assert!(
        until_queued(&laptop, BOB, BOB_TABLET, 0).await,
        "the revoked tablet's copy is still queued"
    );
    assert_eq!(
        queued_for(&laptop, BOB, FIRST_DEVICE).await,
        1,
        "Bob's phone keeps its copy"
    );
}

/// Control: make `Rosters::session_began` do nothing → the tablet's copy stays queued.
#[tokio::test]
async fn a_new_session_fetches_every_listing_again() {
    let mailbox = Arc::new(FakeMailbox::default());
    let (laptop, _bob) = queued_for_bobs_tablet(&mailbox).await;

    mailbox.list_peer(BOB, &[FIRST_DEVICE]);
    laptop.registry.link_up(ALICE);
    assert!(
        until_queued(&laptop, BOB, BOB_TABLET, 0).await,
        "the listing fetched before this session still stands"
    );
}

/// Revoked on Alice's phone, not here. Control: drop the `listing_changed` call in
/// `IlmRegistry::on_server_frame` → the laptop still lists the tablet.
#[tokio::test]
async fn a_device_revoked_on_another_of_the_accounts_devices_leaves_the_roster_at_once() {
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
    laptop.registry.on_server_frame(ALICE, &notice(ALICE));
    assert!(
        own_listing_becomes(&laptop, &[]).await,
        "the revoked tablet is still listed"
    );
}

/// Enrolled and approved elsewhere: the phone publishing its key is the notice. Control: as above.
#[tokio::test]
async fn a_device_enrolled_elsewhere_is_learned_when_the_server_says_so() {
    let mailbox = Arc::new(FakeMailbox::default());
    let (laptop, l, _bob) = laptop_without_timer(&mailbox).await;
    send(&l, BOB, b"while bob is away").await;
    assert!(own_listing_becomes(&laptop, &[]).await, "precondition");

    mailbox.enrol(PHONE);
    laptop.registry.on_server_frame(ALICE, &notice(ALICE));
    assert!(own_listing_becomes(&laptop, &[PHONE]).await);
}

/// The server does not choose which listings the agent keeps. Control: drop the `contains_key`
/// guard in `Rosters::listing_changed` → a roster for Carol is stored.
#[tokio::test]
async fn a_notice_about_an_account_never_sent_to_fetches_nothing() {
    let mailbox = Arc::new(FakeMailbox::default());
    mailbox.list_peer(CAROL, &[FIRST_DEVICE]);
    let (laptop, l, _bob) = laptop_without_timer(&mailbox).await;
    send(&l, BOB, b"while bob is away").await;
    assert!(own_listing_becomes(&laptop, &[]).await, "precondition");

    laptop.registry.on_server_frame(ALICE, &notice(CAROL));
    mailbox.enrol(PHONE);
    laptop.registry.on_server_frame(ALICE, &notice(ALICE));
    // Fetched in order: once the own listing shows the phone, Carol's turn has passed.
    assert!(own_listing_becomes(&laptop, &[PHONE]).await, "precondition");
    let stored = laptop
        .io
        .store
        .lock()
        .get(&format!("ilm_rosters-{ALICE}"))
        .cloned();
    let rosters: HashMap<u64, super::super::roster::Roster> =
        bincode2::deserialize(&stored.expect("stored")).expect("decodes");
    assert!(
        !rosters.contains_key(&CAROL),
        "a roster for Carol was fetched"
    );
}
