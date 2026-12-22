//! Notice v2: what a wake push carries inside its ML-KEM seal, signed by the server's wake key for
//! one device (wake-notifications-decisions.md, "The signature").
//!
//! ```text
//! u8 version (2) ‖ u8 signature version (1: ML-DSA-44) ‖ u8 kind ‖ u64be issued_at_ms ‖
//! u64be expires_at_ms ‖ str server ‖ str account ‖ str device_id ‖ str sender ‖ str sender_name ‖
//! str token ‖ u8 has_text ‖ [32] text digest if has_text ‖ signature
//! ```
//!
//! `str` is a u8 length and UTF-8. The signature covers every byte before it, under the context
//! `citadel-wake-notice-v2`. Naming the device and the expiry is what stops a notice being shown on
//! another device, or after its link has expired. The signature version lets a later algorithm
//! (FN-DSA-1024, once FIPS 206 is final) replace this one without a new format.

use super::signer::{verify, WakeSigningKey, SIGNATURE_LEN};
use citadel_workspace_types::wake_notices::WakeKind;

pub const NOTICE_VERSION: u8 = 2;
pub const SIGNATURE_ML_DSA_44: u8 = 1;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoticeV2 {
    pub kind: WakeKind,
    pub issued_at_ms: u64,
    pub expires_at_ms: u64,
    /// The server's host, as the recipient's session names it.
    pub server: String,
    /// The recipient's account.
    pub account: String,
    pub device_id: String,
    pub sender: String,
    /// The sender's display name, as the server knows it: the only sender a notice can claim.
    pub sender_name: String,
    /// The wake link's token (`kernel::wake_links`).
    pub token: String,
    /// The SHA-256 of the sender's sealed text, when the notice carries some.
    pub text_digest: Option<[u8; 32]>,
}

/// Why a notice was not accepted. A device shows only the generic text for any of them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NoticeRefused {
    Malformed,
    UnknownVersion,
    BadSignature,
    OtherDevice,
    Expired,
}

fn kind_byte(kind: WakeKind) -> u8 {
    match kind {
        WakeKind::Basic => 0,
        WakeKind::Persistent => 1,
        WakeKind::Call => 2,
    }
}

fn kind_of(byte: u8) -> Option<WakeKind> {
    match byte {
        0 => Some(WakeKind::Basic),
        1 => Some(WakeKind::Persistent),
        2 => Some(WakeKind::Call),
        _ => None,
    }
}

fn put_str(out: &mut Vec<u8>, field: &str, name: &str) -> Result<(), String> {
    let len =
        u8::try_from(field.len()).map_err(|_| format!("a notice's {name} is over 255 bytes"))?;
    out.push(len);
    out.extend_from_slice(field.as_bytes());
    Ok(())
}

impl NoticeV2 {
    /// The bytes the signature covers.
    pub fn signed_part(&self) -> Result<Vec<u8>, String> {
        let mut out = vec![NOTICE_VERSION, SIGNATURE_ML_DSA_44, kind_byte(self.kind)];
        out.extend_from_slice(&self.issued_at_ms.to_be_bytes());
        out.extend_from_slice(&self.expires_at_ms.to_be_bytes());
        for (field, name) in [
            (&self.server, "server"),
            (&self.account, "account"),
            (&self.device_id, "device id"),
            (&self.sender, "sender"),
            (&self.sender_name, "sender name"),
            (&self.token, "token"),
        ] {
            put_str(&mut out, field, name)?;
        }
        match &self.text_digest {
            None => out.push(0),
            Some(digest) => {
                out.push(1);
                out.extend_from_slice(digest);
            }
        }
        Ok(out)
    }

    /// The notice and its signature, as a device receives it.
    pub fn sign(&self, key: &WakeSigningKey) -> Result<Vec<u8>, String> {
        let mut out = self.signed_part()?;
        out.extend(key.sign(&out)?);
        Ok(out)
    }

    /// The notice in `bytes`, if `verifying_key` signed it for `device_id` and it is live at `now_ms`.
    /// What a device does before it shows anything (stage 4 does the same in the worker).
    pub fn open(
        bytes: &[u8],
        verifying_key: &[u8],
        device_id: &str,
        now_ms: u64,
    ) -> Result<Self, NoticeRefused> {
        if bytes.len() < 2 + SIGNATURE_LEN {
            return Err(NoticeRefused::Malformed);
        }
        if bytes[0] != NOTICE_VERSION || bytes[1] != SIGNATURE_ML_DSA_44 {
            return Err(NoticeRefused::UnknownVersion);
        }
        let (signed, signature) = bytes.split_at(bytes.len() - SIGNATURE_LEN);
        if !verify(verifying_key, signed, signature) {
            return Err(NoticeRefused::BadSignature);
        }
        let notice = parse(signed).ok_or(NoticeRefused::Malformed)?;
        if notice.device_id != device_id {
            return Err(NoticeRefused::OtherDevice);
        }
        if now_ms >= notice.expires_at_ms {
            return Err(NoticeRefused::Expired);
        }
        Ok(notice)
    }
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        if self.0.len() < n {
            return None;
        }
        let (head, rest) = self.0.split_at(n);
        self.0 = rest;
        Some(head)
    }

    fn u8(&mut self) -> Option<u8> {
        self.take(1).map(|b| b[0])
    }

    fn u64(&mut self) -> Option<u64> {
        self.take(8)?.try_into().ok().map(u64::from_be_bytes)
    }

    fn str(&mut self) -> Option<String> {
        let len = usize::from(self.u8()?);
        String::from_utf8(self.take(len)?.to_vec()).ok()
    }
}

fn parse(signed: &[u8]) -> Option<NoticeV2> {
    let mut r = Reader(signed.get(2..)?);
    let kind = kind_of(r.u8()?)?;
    let issued_at_ms = r.u64()?;
    let expires_at_ms = r.u64()?;
    let [server, account, device_id, sender, sender_name, token] =
        [r.str()?, r.str()?, r.str()?, r.str()?, r.str()?, r.str()?];
    let text_digest = match r.u8()? {
        0 => None,
        1 => Some(r.take(32)?.try_into().ok()?),
        _ => return None,
    };
    r.0.is_empty().then_some(NoticeV2 {
        kind,
        issued_at_ms,
        expires_at_ms,
        server,
        account,
        device_id,
        sender,
        sender_name,
        token,
        text_digest,
    })
}
