//! An account's number is made of its username, so one that begins under the name of an account
//! removed from this device has the same number. On an agent that does not know whose program
//! connects it may be anybody's, and has nothing of the one before it.

use crate::a_leftover_copy_is_paired_again::{chat, handle, writes};
use crate::handover::following::{export, leads, TTL_MS};
use crate::handover::shows::asks;
use crate::handover::Done;
use crate::held_account::{agent, OTHER_PASSWORD};
use crate::pairing::paired;
use crate::support::temp_store;
use citadel_internal_service_test_common::browser_caller::PageTcp;
use citadel_internal_service_test_common::group::{peered, recv_until};
use citadel_internal_service_test_common::group_rejoin::sign_out;
use citadel_internal_service_test_common::pq::{spawn_server, username, Server, PASSWORD};
use citadel_internal_service_test_common::pq_accounts::password_offer;
use citadel_internal_service_test_common::pq_window::{Offer, Window};
use citadel_internal_service_test_common::{setup_log, PeerHandle};
use citadel_internal_service_types::{
    AccountRecordKey, InternalServiceRequest, InternalServiceResponse,
};
use std::collections::BTreeMap;
use std::error::Error;
use std::path::Path;
use uuid::Uuid;
use AccountRecordKey::{DeviceStandings, FileKeys, KeptSession, MailboxKey, PeerPins};

type Copy = BTreeMap<AccountRecordKey, Vec<u8>>;

fn records(answer: InternalServiceResponse) -> Result<Copy, Box<dyn Error>> {
    let InternalServiceResponse::AccountRecordsExported(copy) = answer else {
        return Err(format!("no copy: {answer:?}").into());
    };
    let with_bytes = |one: citadel_internal_service_types::AccountRecord| {
        one.bytes.map(|bytes| (one.key, bytes.to_vec()))
    };
    Ok(copy
        .records
        .records
        .into_iter()
        .filter_map(with_bytes)
        .collect())
}

async fn copy_of(page: &mut PeerHandle) -> Result<Copy, Box<dyn Error>> {
    let request = export(Some(TTL_MS));
    let id = *request.request_id().ok_or("a request with no id")?;
    page.0.send(request)?;
    records(recv_until(&mut page.1, "the copy", |r| r.request_id() == Some(&id)).await)
}

/// Whether a file under `dir` has `what` in it.
pub fn on_disk(dir: &Path, what: &[u8]) -> std::io::Result<bool> {
    for entry in std::fs::read_dir(dir)? {
        let path = entry?.path();
        let found = match path.is_dir() {
            true => on_disk(&path, what)?,
            false => has(&std::fs::read(&path)?, what),
        };
        if found {
            return Ok(true);
        }
    }
    Ok(false)
}

fn has(bytes: &[u8], what: &[u8]) -> bool {
    bytes.windows(what.len()).any(|part| part == what)
}

/// The 32 bytes of the first key in a `FileKeys` record of one account: after its version, the
/// number of accounts, the account and the number of its keys (revfs_seed/file_keys.rs).
pub fn first_file_key(record: &[u8], of: u64) -> Result<&[u8], Box<dyn Error>> {
    assert_eq!(record.get(9..17), Some(of.to_le_bytes().as_slice()));
    Ok(record.get(25..57).ok_or("no file key in it")?)
}

#[tokio::test(flavor = "multi_thread")]
async fn an_account_begun_under_a_removed_ones_name_has_nothing_of_it() -> Done {
    setup_log();
    let (at, theirs) = (
        spawn_server(Server::PostQuantum),
        spawn_server(Server::PostQuantum),
    );
    let store = temp_store();
    let one = agent::<PageTcp>(&temp_store()).await?;
    let here = agent::<PageTcp<false>>(&store).await?;
    let away = agent::<PageTcp>(&temp_store()).await?;
    let (name, friend) = (username("before"), username("friend"));
    let resumes = Offer {
        resume_lifetime_s: Some(3_600),
        ..password_offer()
    };

    // One with a standing, a peer it knows by its key, a conversation, and keys of its own.
    let mut first = Window::open(one).await?;
    first.register(at, &name, PASSWORD).await??;
    let cid = first.sign_in(at, &name, &password_offer()).await??;
    let (mut first, mut phone, _id) = paired(first, cid, here).await?;
    first.disconnect(cid).await?;
    let _writes = asks(&mut phone, leads()).await?;
    let mut peer = Window::open(away).await?;
    peer.register(at, &friend, PASSWORD).await??;
    let peer_cid = peer.sign_in(at, &friend, &password_offer()).await??;
    let (mut phone, mut peer) = (handle(phone, cid), handle(peer, peer_cid));
    peered(&mut phone, &mut peer).await?;
    let said = format!("said before the removal {}", Uuid::new_v4());
    writes(&mut phone, peer_cid, &said).await?;
    let old = copy_of(&mut phone).await?;
    assert!(on_disk(&store, said.as_bytes())?);
    sign_out(&phone.0, &mut phone.1, cid).await?;

    // Somebody else's connection, and a server of theirs.
    let mut page = Window::open(here).await?;
    let nothing = records(asks(&mut page, export(Some(TTL_MS))).await?)?;
    for of_the_old in [PeerPins, DeviceStandings, FileKeys] {
        assert!(
            old.contains_key(&of_the_old),
            "{of_the_old:?}: {:?}",
            old.keys()
        );
        assert_ne!(
            old.get(&of_the_old),
            nothing.get(&of_the_old),
            "{of_the_old:?}"
        );
    }
    let request_id = Uuid::new_v4();
    let remove = InternalServiceRequest::RemoveLocalAccount { request_id, cid };
    let removed = asks(&mut page, remove).await?;
    assert!(
        matches!(
            removed,
            InternalServiceResponse::RemoveLocalAccountSuccess(_)
        ),
        "{removed:?}"
    );
    page.register(theirs, &name, OTHER_PASSWORD).await??;
    let offer = Offer {
        password: Some(OTHER_PASSWORD.into()),
        ..resumes
    };
    assert_eq!(page.sign_in(theirs, &name, &offer).await??, cid);

    let mut page = handle(page, cid);
    let new = copy_of(&mut page).await?;
    assert!(new.contains_key(&AccountRecordKey::Account { cid }));
    for book in [PeerPins, DeviceStandings] {
        assert_eq!(new.get(&book), nothing.get(&book), "{book:?}");
    }
    let key = first_file_key(&old[&FileKeys], cid)?;
    for (record, bytes) in &new {
        assert!(!has(bytes, key), "{record:?} has a file key of the old one");
        assert!(!has(bytes, said.as_bytes()), "{record:?}");
        assert!(!has(bytes, friend.as_bytes()), "{record:?} names its peer");
    }
    for own in [MailboxKey { cid }, KeptSession { cid }] {
        if let Some(was) = old.get(&own) {
            assert_ne!(new.get(&own), Some(was), "{own:?}");
        }
    }
    assert_eq!(chat(&mut page, peer_cid).await?, Vec::<String>::new());
    assert!(!on_disk(&store, said.as_bytes())?);
    assert!(!on_disk(&store, key)?);
    Ok(())
}
