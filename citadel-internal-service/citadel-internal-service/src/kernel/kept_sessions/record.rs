//! A session as the in-page agent keeps it across a reload: what a sign-in by its resume
//! credential needs, and nothing that can be read back from the account store instead. Pure.
//!
//! Only a full session holding a resume credential is kept: that is what signs in again with
//! no password. The record is as secret as the credential it carries: its store is the
//! browser's origin-private storage, which only this origin's code can read.

use crate::kernel::reconnect::{Credentials, Reauth};
use citadel_sdk::prelude::{
    ConnectMode, PreSharedKey, ResumeCredential, SessionSecuritySettings, UdpMode,
};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use uuid::Uuid;
use zeroize::Zeroizing;

/// The layout below; another is refused, never guessed at.
const VERSION: u8 = 1;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Stored {
    version: u8,
    cid: u64,
    username: String,
    /// `ResumeCredential::to_stored`.
    credential: Vec<u8>,
    connect_mode: ConnectMode,
    udp_mode: UdpMode,
    keep_alive_timeout_ms: Option<u64>,
    session_security_settings: SessionSecuritySettings,
    server_password: Option<PreSharedKey>,
    /// A held session's token hashes (kernel/attach_tokens.rs): never a token. Left out of a
    /// session that is not held, whose record an agent from before held sessions reads.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    held_tokens: Option<Vec<Vec<u8>>>,
}

/// A kept session, decoded.
pub(crate) struct KeptSession {
    pub cid: u64,
    pub username: String,
    pub credential: ResumeCredential,
    pub credentials: Credentials,
    /// The token hashes it was held by, when it was held.
    pub held_tokens: Option<Vec<Vec<u8>>>,
}

/// The record for a session opened with `credentials`, or `None` when nothing about it can sign
/// in again without its user: no resume credential, so the session is not kept.
pub(crate) fn record(
    cid: u64,
    username: &str,
    credentials: &Credentials,
    held_tokens: Option<Vec<Vec<u8>>>,
) -> Option<Zeroizing<Vec<u8>>> {
    let Reauth::Resume(credential) = &credentials.reauth else {
        return None;
    };
    let mut stored = Stored {
        version: VERSION,
        cid,
        username: username.to_string(),
        credential: credential.to_stored().to_vec(),
        connect_mode: credentials.connect_mode,
        udp_mode: credentials.udp_mode,
        keep_alive_timeout_ms: credentials
            .keep_alive_timeout
            .map(|t| u64::try_from(t.as_millis()).unwrap_or(u64::MAX)),
        session_security_settings: credentials.session_security_settings,
        server_password: credentials.server_password.clone(),
        held_tokens,
    };
    let encoded = serde_json::to_vec(&stored).map(Zeroizing::new).ok();
    zeroize::Zeroize::zeroize(&mut stored.credential);
    encoded
}

/// A kept session's record as another agent of this device is given it (kernel/handover):
/// without its token hashes, which is the layout every agent reads, one from before held
/// sessions included -- that one refuses a record with a field it does not know, and with it
/// the whole hand-over. The session arrives not held; its page holds it when it has it again.
/// Bytes that are no record of this layout go as they are, for the one taking them to judge.
pub(crate) fn handed_over(bytes: &[u8]) -> Zeroizing<Vec<u8>> {
    let as_they_are = || Zeroizing::new(bytes.to_vec());
    let Ok(mut stored) = serde_json::from_slice::<Stored>(bytes) else {
        return as_they_are();
    };
    let held = stored.held_tokens.take().is_some();
    let encoded = match held {
        true => serde_json::to_vec(&stored).map(Zeroizing::new).ok(),
        false => None,
    };
    zeroize::Zeroize::zeroize(&mut stored.credential);
    encoded.unwrap_or_else(as_they_are)
}

/// `bytes` as a kept session, refused when it is not one this layout wrote.
pub(crate) fn read(bytes: &[u8]) -> Result<KeptSession, String> {
    let mut stored: Stored =
        serde_json::from_slice(bytes).map_err(|err| format!("a kept session: {err}"))?;
    if stored.version != VERSION {
        return Err(format!("a kept session of version {}", stored.version));
    }
    let credential = ResumeCredential::from_stored(&stored.credential);
    zeroize::Zeroize::zeroize(&mut stored.credential);
    let credential = credential.map_err(|err| format!("a kept session's credential: {err}"))?;
    if credential.cid() != stored.cid {
        return Err("a kept session whose credential names another account".into());
    }
    Ok(KeptSession {
        cid: stored.cid,
        username: stored.username,
        credentials: Credentials {
            reauth: Reauth::Resume(credential.clone()),
            connect_mode: stored.connect_mode,
            udp_mode: stored.udp_mode,
            keep_alive_timeout: stored.keep_alive_timeout_ms.map(Duration::from_millis),
            session_security_settings: stored.session_security_settings,
            server_password: stored.server_password,
            // A restore is a new sign-in; its notifications carry an id of their own.
            connect_request_id: Uuid::new_v4(),
        },
        credential,
        held_tokens: stored.held_tokens.take(),
    })
}

#[cfg(test)]
#[path = "record_tests.rs"]
mod tests;
