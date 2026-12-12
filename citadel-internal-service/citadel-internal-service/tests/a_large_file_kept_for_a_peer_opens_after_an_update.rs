//! A file larger than one 3 MiB group, stored with a peer's agent, opens again after that agent is
//! updated. The holder used to cut the stored file where the plaintext was cut, not where its
//! owner had sealed it, so every read of one failed ("a RE-VFS group failed to open"). The stored
//! bytes were right, so the file an older agent stored opens once its holder is updated.
//!
//! Storing and reading share nothing but the three data directories, so the first can run on an
//! older version. Here both run on this one. Across versions, with this file and
//! `peer_file_support/` added to the older checkout's `tests/integration.rs`:
//!
//! ```text
//! CITADEL_STORED_FILE=<empty dir> cargo test --test integration an_older_version_stores -- --ignored
//! CITADEL_STORED_FILE=<same dir>  cargo test --test integration this_version_reads -- --ignored
//! ```
//!
//! Control: on Citadel-Protocol d6d02d40, the SDK before the fix, the read fails.

use crate::peer_file::{connect, spawn_server, Person, Result};
use crate::support::{expect, temp_store};

use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{FileSource, InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::prelude::*;
use std::path::Path;
use uuid::Uuid;

const SHARED_DIR: &str = "CITADEL_STORED_FILE";
const VIRTUAL_PATH: &str = "/vfs/large.bin";
const OWNER: &str = "file.owner";
const HOLDER: &str = "file.holder";

/// Over two groups, its bytes differing from group to group.
fn large_file() -> Vec<u8> {
    (0..7 * 1024 * 1024 + 11u32)
        .map(|i| (i ^ (i >> 13)) as u8)
        .collect()
}

/// The owner stores the file with the holder's agent, and everyone stops.
async fn store(root: &Path) -> Result<()> {
    std::fs::create_dir_all(root)?;
    let source = root.join("large.bin");
    std::fs::write(&source, large_file())?;
    let address = spawn_server(root)?;
    let mut owner = Person::arrive(root, &address, OWNER, true).await?;
    let mut holder = Person::arrive(root, &address, HOLDER, true).await?;

    owner.register_with(holder.cid).await?;
    expect(&mut holder.stream, |response| {
        matches!(
            response,
            InternalServiceResponse::PeerRegisterNotification(_)
        )
        .then_some(())
    })
    .await?;
    holder.register_with(owner.cid).await?;
    for person in [&mut owner, &mut holder] {
        expect(&mut person.stream, |response| {
            matches!(response, InternalServiceResponse::PeerRegisterSuccess(_)).then_some(())
        })
        .await?;
    }
    connect(&mut owner, &mut holder).await?;

    owner
        .ask(InternalServiceRequest::SendFile {
            request_id: Uuid::new_v4(),
            source: FileSource::Path(source),
            cid: owner.cid,
            transfer_type: TransferType::RemoteEncryptedVirtualFilesystem {
                virtual_path: VIRTUAL_PATH.into(),
                security_level: Default::default(),
            },
            peer_cid: Some(holder.cid),
            chunk_size: None,
        })
        .await?;
    owner.transferred().await?;
    holder.transferred().await?;
    owner.leave().await?;
    holder.leave().await
}

/// Everyone starts again on the same data, and the owner reads the file back.
async fn read(root: &Path) -> Result<()> {
    let address = spawn_server(root)?;
    let mut owner = Person::arrive(root, &address, OWNER, false).await?;
    let mut holder = Person::arrive(root, &address, HOLDER, false).await?;
    connect(&mut owner, &mut holder).await?;
    owner
        .ask(InternalServiceRequest::DownloadFile {
            virtual_directory: VIRTUAL_PATH.into(),
            security_level: None,
            delete_on_pull: false,
            cid: owner.cid,
            peer_cid: Some(holder.cid),
            request_id: Uuid::new_v4(),
        })
        .await?;
    let copy = owner.transferred().await?.ok_or("the read named no file")?;
    assert!(
        std::fs::read(copy)? == large_file(),
        "the file read back is not the one stored"
    );
    Ok(())
}

/// Runs one phase as a process of its own would: when it ends, so does every task it started, and
/// the server's port is free again.
fn phase(run: impl std::future::Future<Output = Result<()>>) -> Result<()> {
    common::setup_log();
    tokio::runtime::Runtime::new()?.block_on(run)
}

#[test]
fn a_large_file_kept_for_a_peer_opens_after_an_update() -> Result<()> {
    let root = temp_store();
    phase(store(&root))?;
    phase(read(&root))?;
    Ok(std::fs::remove_dir_all(&root)?)
}

#[test]
#[ignore = "run from an older checkout, with CITADEL_STORED_FILE naming an empty directory"]
fn an_older_version_stores() -> Result<()> {
    phase(store(Path::new(&std::env::var(SHARED_DIR)?)))
}

#[test]
#[ignore = "needs CITADEL_STORED_FILE, the directory an older version's run stored in"]
fn this_version_reads_what_an_older_one_stored() -> Result<()> {
    phase(read(Path::new(&std::env::var(SHARED_DIR)?)))
}
