//! A whole account record at rest beside the account it is of (handover/set_by.rs): AES-256-GCM
//! under the vault's current key. The associated data names the use and the account, so what is
//! sealed for one opens for no other, nor as an account's roots (seal.rs).

use super::keyring::VaultKeys;
use super::seal::NONCE_LEN;
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use zeroize::Zeroizing;

const RECORD_AD: &[u8] = b"citadel-agent-account-set-by-v1";

fn associated_data(cid: u64) -> Vec<u8> {
    [RECORD_AD, &[0], &cid.to_be_bytes()].concat()
}

/// `nonce ‖ AES-256-GCM(record)`.
pub(crate) fn seal_record(record: &[u8], keys: &VaultKeys, cid: u64) -> Result<Vec<u8>, String> {
    let mut nonce = [0u8; NONCE_LEN];
    getrandom::fill(&mut nonce).map_err(|err| format!("no OS randomness for a nonce: {err}"))?;
    let payload = Payload {
        msg: record,
        aad: &associated_data(cid),
    };
    let sealed = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&*keys.current))
        .encrypt(Nonce::from_slice(&nonce), payload)
        .map_err(|_| "the record is too large to seal".to_string())?;
    Ok([&nonce[..], &sealed].concat())
}

/// Under any key of the vault: a renewal keeps every older one.
pub(crate) fn open_record(
    sealed: &[u8],
    keys: &VaultKeys,
    cid: u64,
) -> Result<Zeroizing<Vec<u8>>, String> {
    let malformed = || format!("a version of account {cid} is malformed");
    let (nonce, body) = sealed.split_at_checked(NONCE_LEN).ok_or_else(malformed)?;
    let aad = associated_data(cid);
    let opened = keys.all().find_map(|key| {
        let payload = Payload {
            msg: body,
            aad: &aad,
        };
        Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key))
            .decrypt(Nonce::from_slice(nonce), payload)
            .ok()
    });
    let opened = opened.map(Zeroizing::new);
    opened.ok_or_else(|| format!("no key of this agent opens a version of account {cid}"))
}
