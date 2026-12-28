use super::*;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};

const ALICE: AccountRecordKey = AccountRecordKey::Account { cid: 7 };
const BOB: AccountRecordKey = AccountRecordKey::Account { cid: 9 };

fn lease(holder: LeaseHolder, generation: u64) -> Option<WriterLease> {
    Some(WriterLease {
        holder,
        generation,
        expires_at_ms: 0,
    })
}

impl Manifest {
    /// `stamp_for_export` with nothing lost.
    fn stamp(
        &mut self,
        me: LeaseHolder,
        stored: BTreeMap<AccountRecordKey, Vec<u8>>,
    ) -> Result<Vec<AccountRecord>, TwoWriters> {
        self.stamp_for_export(me, stored, &|_key| false)
    }
}

fn stored(entries: &[(AccountRecordKey, &[u8])]) -> BTreeMap<AccountRecordKey, Vec<u8>> {
    entries.iter().map(|(k, v)| (*k, v.to_vec())).collect()
}

fn generation(lease: u64, seq: u64) -> RecordGeneration {
    RecordGeneration { lease, seq }
}

fn record(key: AccountRecordKey, lease: u64, seq: u64, bytes: &[u8]) -> AccountRecord {
    AccountRecord {
        key,
        generation: generation(lease, seq),
        bytes: Some(bytes.to_vec()),
    }
}

#[test]
fn an_existing_install_stamps_everything_at_generation_zero() {
    let mut manifest = Manifest::default();
    let records = manifest
        .stamp(InstalledAgent, stored(&[(ALICE, b"a"), (BOB, b"b")]))
        .unwrap();
    let generations: Vec<_> = records.iter().map(|r| (r.key, r.generation)).collect();
    assert_eq!(
        generations,
        vec![(ALICE, generation(0, 1)), (BOB, generation(0, 2))]
    );
}

#[test]
fn the_writer_stamps_only_what_changed_under_its_lease() {
    let mut manifest = Manifest {
        lease: lease(InPageAgent, 4),
        ..Manifest::default()
    };
    let _first = manifest
        .stamp(InPageAgent, stored(&[(ALICE, b"a"), (BOB, b"b")]))
        .unwrap();
    let again = manifest
        .stamp(InPageAgent, stored(&[(ALICE, b"a2"), (BOB, b"b")]))
        .unwrap();
    assert_eq!(again[0].generation, generation(4, 3), "alice changed");
    assert_eq!(again[1].generation, generation(4, 2), "bob did not");
}

#[test]
fn a_removal_is_stamped_and_exported_as_a_record_with_no_bytes() {
    let mut manifest = Manifest::default();
    let _first = manifest
        .stamp(InstalledAgent, stored(&[(ALICE, b"a")]))
        .unwrap();
    let gone = manifest.stamp(InstalledAgent, stored(&[])).unwrap();
    assert_eq!(gone.len(), 1);
    assert_eq!(gone[0].bytes, None);
    assert_eq!(gone[0].generation, generation(0, 2));
}

#[test]
fn a_change_on_an_agent_that_is_not_the_writer_is_two_writers() {
    let mut manifest = Manifest::default();
    let _first = manifest
        .stamp(InstalledAgent, stored(&[(ALICE, b"a")]))
        .unwrap();
    manifest.lease = lease(InPageAgent, 1);
    let before = manifest.clone();
    assert_eq!(
        manifest.stamp(InstalledAgent, stored(&[(ALICE, b"changed")])),
        Err(TwoWriters(ALICE))
    );
    assert_eq!(manifest, before, "a refused stamp changes nothing");
    assert!(manifest
        .stamp(InstalledAgent, stored(&[(ALICE, b"a")]))
        .is_ok());
}

#[test]
fn an_import_takes_only_newer_generations() {
    let mut manifest = Manifest::default();
    manifest.written(ALICE, generation(3, 5), digest(Some(b"a")));
    manifest.written(BOB, generation(3, 6), digest(Some(b"b")));
    let incoming = vec![
        record(ALICE, 4, 1, b"newer lease"),
        record(BOB, 3, 2, b"older seq"),
        record(AccountRecordKey::Identity, 1, 1, b"unknown here"),
    ];
    let held = stored(&[(ALICE, b"a"), (BOB, b"b")]);
    let keys: Vec<_> = manifest
        .newer(&incoming, &held)
        .iter()
        .map(|r| r.key)
        .collect();
    assert_eq!(keys, vec![ALICE, AccountRecordKey::Identity]);
}

#[test]
fn the_same_generation_is_the_same_write_and_is_left_alone() {
    let mut manifest = Manifest::default();
    manifest.written(ALICE, generation(2, 2), digest(Some(b"stored here")));
    let incoming = vec![record(ALICE, 2, 2, b"encoded there")];
    assert!(manifest
        .newer(&incoming, &stored(&[(ALICE, b"stored here")]))
        .is_empty());
}

#[test]
fn a_session_kept_in_memory_is_written_again_when_a_restart_lost_it() {
    let session = AccountRecordKey::KeptSession { cid: 7 };
    let mut manifest = Manifest::default();
    manifest.written(session, generation(2, 2), digest(Some(b"kept in memory")));
    let incoming = vec![record(session, 2, 2, b"kept in memory")];
    assert_eq!(
        manifest.newer(&incoming, &stored(&[])),
        vec![&incoming[0]],
        "a restart lost it, so the import restores it"
    );
}

/// The installed agent holds kept sessions in memory alone: after a restart an export finds none,
/// and must not tell the browser, which holds the only copy, that they were removed. One that ended
/// in this process (signed out, refused, the account removed) is a removal as before.
#[test]
fn an_export_keeps_quiet_about_sessions_a_restart_lost_but_not_about_a_sign_out() {
    let alice = AccountRecordKey::KeptSession { cid: 7 };
    let bob = AccountRecordKey::KeptSession { cid: 9 };
    let mut manifest = Manifest {
        lease: lease(InstalledAgent, 5),
        ..Manifest::default()
    };
    let first = manifest
        .stamp(InstalledAgent, stored(&[(alice, b"a"), (bob, b"b")]))
        .unwrap();
    let lost_in_the_restart = |key: AccountRecordKey| key == alice;
    let after = manifest
        .stamp_for_export(InstalledAgent, stored(&[]), &lost_in_the_restart)
        .unwrap();
    let removed: Vec<_> = after.iter().map(|r| (r.key, r.bytes.is_none())).collect();
    assert_eq!(
        removed,
        vec![(bob, true)],
        "bob signed out; alice is left out"
    );
    assert!(after[0].generation > first[1].generation);
    let again = manifest
        .stamp_for_export(
            InstalledAgent,
            stored(&[(alice, b"a")]),
            &lost_in_the_restart,
        )
        .unwrap();
    assert_eq!(
        again[0].generation, first[0].generation,
        "given back as it was, still the same write"
    );
}

#[test]
fn a_repeated_hand_over_leaves_alone_what_changed_here_since() {
    let session = AccountRecordKey::KeptSession { cid: 7 };
    let mut manifest = Manifest::default();
    manifest.written(ALICE, generation(2, 1), digest(Some(b"as it came")));
    manifest.written(session, generation(2, 2), digest(Some(b"as it came")));
    let incoming = vec![
        record(ALICE, 2, 1, b"as it came"),
        record(session, 2, 2, b"as it came"),
    ];
    let here = stored(&[(ALICE, b"talked since"), (session, b"signed in since")]);
    assert_eq!(
        manifest.newer(&incoming, &here),
        Vec::<&AccountRecord>::new()
    );
    assert_eq!(
        manifest.newer(&incoming[..1], &stored(&[])),
        Vec::<&AccountRecord>::new(),
        "an account that is gone was removed here"
    );
}

#[test]
fn what_an_import_wrote_is_not_restamped_by_the_follower() {
    let mut manifest = Manifest {
        lease: lease(InstalledAgent, 5),
        ..Manifest::default()
    };
    manifest.written(ALICE, generation(5, 1), digest(Some(b"a")));
    let records = manifest
        .stamp(InPageAgent, stored(&[(ALICE, b"a")]))
        .unwrap();
    assert_eq!(records[0].generation, generation(5, 1));
}

#[test]
fn generations_order_by_lease_then_write() {
    assert!(generation(2, 1) > generation(1, 99));
    assert!(generation(2, 2) > generation(2, 1));
}

/// An account whose record cannot be read now (unreadable.rs) is absent from what the port gives,
/// and is not a removal: the other agent's copy is all that is left of it.
#[test]
fn an_export_keeps_quiet_about_an_account_it_cannot_read() {
    let mut manifest = Manifest {
        lease: lease(InstalledAgent, 5),
        ..Manifest::default()
    };
    let _first = manifest
        .stamp(InstalledAgent, stored(&[(ALICE, b"a"), (BOB, b"b")]))
        .unwrap();
    let unreadable = |key: AccountRecordKey| key == ALICE;
    let after = manifest
        .stamp_for_export(InstalledAgent, stored(&[(BOB, b"b")]), &unreadable)
        .unwrap();
    let sent: Vec<_> = after.iter().map(|r| (r.key, r.bytes.is_none())).collect();
    assert_eq!(sent, vec![(BOB, false)], "alice is left out, not removed");
}
