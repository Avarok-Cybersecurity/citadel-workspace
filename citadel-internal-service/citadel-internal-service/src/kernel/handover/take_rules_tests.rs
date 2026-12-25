use super::*;
use crate::kernel::handover::ports::Stored;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};
use citadel_internal_service_types::{LeaseHolder, RecordGeneration};
use AccountRecordKey::{Account, Identity, KeptSession, MailboxKey, PageValues};

const NOW: u64 = 1_000;
const HELD: u64 = 7;
const NEW: u64 = 8;

fn sent(key: AccountRecordKey, bytes: Option<&[u8]>) -> AccountRecord {
    AccountRecord {
        key,
        generation: RecordGeneration { lease: 9, seq: 1 },
        bytes: bytes.map(<[u8]>::to_vec),
    }
}

fn lease(holder: LeaseHolder, expires_at_ms: u64) -> Option<WriterLease> {
    Some(WriterLease {
        holder,
        generation: 1,
        expires_at_ms,
    })
}

/// What an agent that has `HELD` takes and keeps of `records`; `same`: `HELD` is the same account
/// there.
fn choose(
    lease: Option<WriterLease>,
    records: &[AccountRecord],
    same: bool,
) -> Result<(Vec<AccountRecordKey>, Vec<AccountRecordKey>), HandoverRefusalDetail> {
    let stored = Stored::from([(Account { cid: HELD }, b"own".to_vec())]);
    let here = Here {
        stored: &stored,
        unreadable: &BTreeSet::new(),
        shown: &BTreeSet::from([HELD]),
        wrote: &BTreeSet::new(),
        lease,
        now_ms: NOW,
    };
    let keys = |records: &[AccountRecord]| records.iter().map(|one| one.key).collect();
    taking(&here, &records.iter().collect::<Vec<_>>(), &|_, _, _| {
        Ok(same)
    })
    .map(|taking| (keys(&taking.write), keys(&taking.keep)))
    .map_err(|refused| {
        refused
            .detail
            .expect("a refusal of these rules names its detail")
    })
}

#[test]
fn an_account_held_here_is_taken_only_once_this_agent_stopped_running_it() {
    let theirs = [sent(Account { cid: HELD }, Some(b"theirs"))];
    let taken = Ok((vec![theirs[0].key], vec![]));
    let kept = Ok((vec![], vec![theirs[0].key]));
    assert_eq!(choose(lease(InstalledAgent, NOW), &theirs, true), taken);
    assert_eq!(choose(lease(InPageAgent, NOW + 1), &theirs, true), taken);
    assert_eq!(choose(lease(InstalledAgent, NOW + 1), &theirs, true), kept);
    assert_eq!(
        choose(None, &theirs, true),
        kept,
        "it never lent its accounts"
    );
}

#[test]
fn an_account_with_another_key_server_or_sign_in_refuses_the_whole_handover() {
    let theirs = [
        sent(Account { cid: NEW }, Some(b"new")),
        sent(Account { cid: HELD }, Some(b"theirs")),
    ];
    let refused = choose(lease(InstalledAgent, NOW), &theirs, false);
    assert_eq!(refused, Err(HandoverRefusalDetail::AccountDiffers));
    // While this agent runs it, its own is simply newer: no page can have it refuse for good.
    let kept = choose(lease(InstalledAgent, NOW + 1), &theirs, false).unwrap();
    assert_eq!(kept, (vec![theirs[0].key], vec![theirs[1].key]));
}

#[test]
fn a_new_account_comes_with_its_mailbox_key_and_its_session() {
    let theirs = [
        sent(Account { cid: NEW }, Some(b"new")),
        sent(MailboxKey { cid: NEW }, Some(b"key")),
        sent(KeptSession { cid: NEW }, Some(b"session")),
        sent(PageValues, Some(b"values")),
    ];
    let (taken, kept) = choose(lease(InstalledAgent, NOW + 1), &theirs, true).unwrap();
    assert_eq!(taken.len(), 4);
    assert!(kept.is_empty());
}

#[test]
fn a_mailbox_key_or_a_session_of_an_account_not_here_is_not_taken() {
    let theirs = [
        sent(MailboxKey { cid: NEW }, Some(b"key")),
        sent(KeptSession { cid: NEW }, Some(b"session")),
    ];
    let (taken, kept) = choose(lease(InstalledAgent, NOW), &theirs, true).unwrap();
    assert!(taken.is_empty(), "{taken:?}");
    assert_eq!(kept.len(), 2);
}

#[test]
fn the_removal_of_an_account_is_not_applied() {
    let theirs = [
        sent(Account { cid: HELD }, None),
        sent(MailboxKey { cid: HELD }, None),
    ];
    let (taken, kept) = choose(lease(InstalledAgent, NOW), &theirs, true).unwrap();
    assert!(taken.is_empty(), "{taken:?}");
    assert_eq!(kept.len(), 2);
}

#[test]
fn an_account_that_cannot_be_read_here_is_kept_and_named() {
    let here = Here {
        stored: &Stored::new(),
        unreadable: &BTreeSet::from([HELD]),
        shown: &BTreeSet::new(),
        wrote: &BTreeSet::new(),
        lease: lease(InstalledAgent, NOW),
        now_ms: NOW,
    };
    let theirs = sent(Account { cid: HELD }, Some(b"theirs"));
    let taking = taking(&here, &[&theirs], &|_, _, _| Ok(true)).unwrap();
    assert_eq!(taking.unreadable, [HELD]);
    assert!(taking.write.is_empty());
}

/// As `choose`, for someone who has shown nothing.
fn choose_unshown(records: &[AccountRecord]) -> (Vec<AccountRecordKey>, Vec<AccountRecordKey>) {
    let here = Here {
        stored: &Stored::from([(Account { cid: HELD }, b"own".to_vec())]),
        unreadable: &BTreeSet::new(),
        shown: &BTreeSet::new(),
        wrote: &BTreeSet::new(),
        lease: lease(InstalledAgent, NOW + 1),
        now_ms: NOW,
    };
    let taken = taking(&here, &records.iter().collect::<Vec<_>>(), &|_, _, _| {
        Ok(true)
    });
    let taken = taken.unwrap();
    let keys = |records: &[AccountRecord]| records.iter().map(|one| one.key).collect();
    (keys(&taken.write), keys(&taken.keep))
}

#[test]
fn of_an_account_nobody_has_shown_only_what_the_server_judges_is_taken() {
    let theirs = [
        sent(MailboxKey { cid: HELD }, Some(b"key")),
        sent(KeptSession { cid: HELD }, Some(b"session")),
        sent(PageValues, Some(b"values")),
    ];
    let (taken, kept) = choose_unshown(&theirs);
    assert_eq!(taken, [KeptSession { cid: HELD }]);
    assert_eq!(kept, [MailboxKey { cid: HELD }, PageValues]);
    let (taken, kept) = choose_unshown(&[sent(KeptSession { cid: HELD }, None)]);
    assert!(taken.is_empty(), "a restart still brings its session back");
    assert_eq!(kept.len(), 1);
}

mod identity {
    use super::*;
    use crate::kernel::identity::record::IdentityRecord;
    use crate::kernel::identity::seal::{SealedSeed, MIN_PARAMS};

    fn record(person: u8, sealed: u8) -> Vec<u8> {
        let pk = citadel_identity::Identity::from_seed(&[person; 32])
            .public_key()
            .clone();
        let sealed = SealedSeed {
            kdf: MIN_PARAMS,
            salt: [sealed; 32],
            nonce: [2; 12],
            ciphertext: vec![9; 48],
        };
        IdentityRecord::new(pk, 1_794_700_800, sealed).encode()
    }

    fn with(own: Option<Vec<u8>>, theirs: Vec<u8>) -> Result<usize, Option<HandoverRefusalDetail>> {
        let stored: Stored = own.map(|own| (Identity, own)).into_iter().collect();
        let here = Here {
            stored: &stored,
            unreadable: &BTreeSet::new(),
            shown: &BTreeSet::from([HELD]),
            wrote: &BTreeSet::new(),
            lease: None,
            now_ms: NOW,
        };
        let theirs = sent(Identity, Some(&theirs));
        taking(&here, &[&theirs], &|_, _, _| Ok(true))
            .map(|taking| taking.write.len())
            .map_err(|refused| refused.detail)
    }

    #[test]
    fn an_identity_is_taken_only_where_there_is_none() {
        assert_eq!(with(None, record(1, 1)), Ok(1));
        assert_eq!(with(Some(record(1, 1)), record(1, 5)), Ok(0));
        let another = with(Some(record(1, 1)), record(2, 1));
        assert_eq!(another, Err(Some(HandoverRefusalDetail::AnotherIdentity)));
        let unread = with(Some(b"damaged".to_vec()), record(2, 1));
        assert_eq!(unread, Err(Some(HandoverRefusalDetail::AnotherIdentity)));
    }
}
