//! An account signed out on an agent, and the note its browser makes of deleting it.

use crate::a_leftover_copy_is_paired_again::{handle, writes};
use crate::a_removed_account_leaves_nothing_to_the_next::first_file_key;
use crate::handover::following::{export, import, leads, TTL_MS};
use crate::handover::shows::asks;
use crate::handover::{copied, records_of};
use crate::held_account::agent;
use crate::support::temp_store;
use citadel_internal_service_test_common::browser_caller::PageTcp;
use citadel_internal_service_test_common::group::peered;
use citadel_internal_service_test_common::group_rejoin::sign_out;
use citadel_internal_service_test_common::pq::{spawn_server, username, Server, PASSWORD};
use citadel_internal_service_test_common::pq_accounts::password_offer;
use citadel_internal_service_test_common::pq_window::Window;
use citadel_internal_service_types::{
    AccountRecord, AccountRecordKey, AccountRecords, InternalServiceRequest,
    InternalServiceResponse, LeaseHolder, LeaseIntent, RecordGeneration, RemovalAct, RemovalNote,
    SettledRemoval, WriterLease,
};
use citadel_sdk::prelude::{AccountSigningKey, StackedRatchet};
use citadel_user::client_account::ClientNetworkAccount;
use citadel_user::serialization::SyncIO;
use sha2::{Digest, Sha256};
use std::error::Error;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

/// What was said in the account, less what makes it this test's.
const SAID: &str = "said before the account was deleted";

pub struct Deleted {
    pub agent: SocketAddr,
    pub store: PathBuf,
    pub server: SocketAddr,
    pub name: String,
    pub cid: u64,
    pub peer: u64,
    pub said: String,
    /// The account's record, and those beside it, as the browser had them.
    pub copy: Vec<AccountRecord>,
    pub key: AccountSigningKey,
}

pub fn now_ms() -> u64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH);
    since.map_or(0, |since| since.as_millis() as u64)
}

/// The bytes that are signed, written out here so that they stay as they are.
pub fn statement(label: &[u8], act: u8, note: &RemovalNote) -> Vec<u8> {
    let mut said = label.to_vec();
    said.extend([0, act]);
    said.extend(note.cid.to_be_bytes());
    said.extend(Sha256::digest(&note.public_key));
    said.extend(note.made_at_ms.to_be_bytes());
    said
}

pub fn note(key: &AccountSigningKey, cid: u64, made_at_ms: u64) -> RemovalNote {
    let mut note = RemovalNote {
        cid,
        act: RemovalAct::Deleted,
        public_key: key.public_key(),
        made_at_ms,
        signature: Vec::new(),
    };
    note.signature = key.sign(&statement(b"citadel-agent-account-removed-v1", 1, &note));
    note
}

impl Deleted {
    pub fn note(&self) -> RemovalNote {
        note(&self.key, self.cid, now_ms())
    }
}

pub async fn copy_for(page: &mut Window) -> Result<AccountRecords, Box<dyn Error>> {
    match asks(page, export(Some(TTL_MS))).await? {
        InternalServiceResponse::AccountRecordsExported(copy) => Ok(copy.records),
        other => Err(format!("no copy: {other:?}").into()),
    }
}

pub fn key_of(cid: u64, records: &[AccountRecord]) -> Result<AccountSigningKey, Box<dyn Error>> {
    let of = |one: &&AccountRecord| one.key == AccountRecordKey::Account { cid };
    let record = records.iter().find(of).and_then(|one| one.bytes.as_ref());
    let bytes = record.ok_or("no record of the account")?.to_vec();
    let account =
        ClientNetworkAccount::<StackedRatchet, StackedRatchet>::deserialize_from_owned_vector(
            bytes,
        )?;
    Ok(account.p2p_signing_key().ok_or("no signing key")?)
}

/// The first file key in `records`, which are of account `cid` alone.
pub fn file_key_of(records: &[AccountRecord], cid: u64) -> Result<Vec<u8>, Box<dyn Error>> {
    let keys = file_keys(records).ok_or("no file keys")?;
    Ok(first_file_key(keys, cid)?.to_vec())
}

fn file_keys(records: &[AccountRecord]) -> Option<&[u8]> {
    let of = |one: &&AccountRecord| one.key == AccountRecordKey::FileKeys;
    records.iter().find(of)?.bytes.as_deref()
}

pub fn has_file_key(records: &[AccountRecord], key: &[u8]) -> bool {
    file_keys(records).is_some_and(|keys| keys.windows(key.len()).any(|one| one == key))
}

/// `copy` as a browser that went on alone gives it: newer than anything the agent has.
pub fn newer(copy: &[AccountRecord]) -> Vec<AccountRecord> {
    let given = copy.iter().map(|one| AccountRecord {
        generation: RecordGeneration {
            lease: now_ms(),
            seq: 1,
        },
        ..one.clone()
    });
    given.collect()
}

/// What the page hands over after its own agent had the accounts.
pub fn gives(
    records: Vec<AccountRecord>,
    removed: Option<Vec<RemovalNote>>,
) -> InternalServiceRequest {
    let lease = WriterLease {
        holder: LeaseHolder::InPageAgent,
        generation: now_ms(),
        expires_at_ms: now_ms(),
    };
    let given = AccountRecords {
        lease: Some(lease),
        records,
        removed,
        settled: None,
        another: None,
    };
    import(given, LeaseIntent::TakeLease { ttl_ms: TTL_MS })
}

/// Hands over, and says what the next copy tells the browser of its notes.
pub async fn handed_over(
    page: &mut Window,
    records: Vec<AccountRecord>,
    removed: Vec<RemovalNote>,
) -> Result<Vec<SettledRemoval>, Box<dyn Error>> {
    let answer = asks(page, gives(records, Some(removed))).await?;
    if !matches!(answer, InternalServiceResponse::AccountRecordsImported(_)) {
        return Err(format!("not taken: {answer:?}").into());
    }
    Ok(copy_for(page).await?.settled.unwrap_or_default())
}

pub fn settles(note: &RemovalNote) -> SettledRemoval {
    SettledRemoval {
        cid: note.cid,
        made_at_ms: note.made_at_ms,
    }
}

/// The agent was away for longer than its lease, as when a browser goes on without it.
pub fn was_away(store: &Path) -> Result<(), Box<dyn Error>> {
    let path = store.join("handover/handover.json");
    let mut manifest: serde_json::Value = serde_json::from_slice(&std::fs::read(&path)?)?;
    let ends = manifest.pointer_mut("/lease/expires_at_ms");
    *ends.ok_or("no lease")? = 1.into();
    Ok(std::fs::write(&path, manifest.to_string())?)
}

/// An account with a conversation, signed out on an agent that had it copied to a browser.
pub async fn held<const CHECKED: bool>() -> Result<Deleted, Box<dyn Error>> {
    citadel_internal_service_test_common::setup_log();
    let server = spawn_server(Server::PostQuantum);
    let store = temp_store();
    let here = agent::<PageTcp<CHECKED>>(&store).await?;
    let away = agent::<PageTcp>(&temp_store()).await?;
    let (name, friend) = (username("deleted"), username("friend"));
    let mut page = Window::open(here).await?;
    page.register(server, &name, PASSWORD).await??;
    let cid = page.sign_in(server, &name, &password_offer()).await??;
    let _writes = asks(&mut page, leads()).await?;
    let copy = copy_for(&mut page).await?.records;
    let mut other = Window::open(away).await?;
    other.register(server, &friend, PASSWORD).await??;
    let peer = other.sign_in(server, &friend, &password_offer()).await??;
    let (mut me, mut them) = (handle(page, cid), handle(other, peer));
    peered(&mut me, &mut them).await?;
    let said = format!("{SAID} {}", Uuid::new_v4());
    writes(&mut me, peer, &said).await?;
    sign_out(&me.0, &mut me.1, cid).await?;
    was_away(&store)?;
    Ok(Deleted {
        agent: here,
        store,
        server,
        name,
        cid,
        peer,
        said,
        key: key_of(cid, &copy)?,
        copy,
    })
}

/// The accounts on the agent, asked of itself.
pub async fn accounts_on(page: &mut Window) -> Result<Vec<u64>, Box<dyn Error>> {
    let request = InternalServiceRequest::GetAccountInformation {
        request_id: Uuid::new_v4(),
        cid: None,
    };
    match asks(page, request).await? {
        InternalServiceResponse::GetAccountInformationResponse(all) => {
            Ok(all.accounts.keys().copied().collect())
        }
        other => Err(format!("no accounts: {other:?}").into()),
    }
}

/// The browser's own account under the same name, made after the other was deleted, as that
/// browser gives it.
pub async fn made_again(held: &Deleted) -> Result<Vec<AccountRecord>, Box<dyn Error>> {
    let server = spawn_server(Server::PostQuantum);
    let store = temp_store();
    let mut browser = Window::open(agent::<PageTcp>(&store).await?).await?;
    browser.register(server, &held.name, PASSWORD).await??;
    let offer = password_offer();
    let cid = browser.sign_in(server, &held.name, &offer).await??;
    assert_eq!(cid, held.cid, "one name is one number");
    browser.disconnect(held.cid).await?;
    Ok(records_of(&copied(&store)?).await?.records)
}
