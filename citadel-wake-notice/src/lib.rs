//! Notice v2: what a wake push carries inside the seal, signed by the server's ML-DSA-44 wake key
//! for one device (docs/plans/wake-notifications-decisions.md, "The signature"). One codec for the
//! server that signs (citadel-workspace-server-kernel) and the service worker that checks
//! (citadel-wake-seal's `wake_open_notice`).
//!
//! ```text
//! u8 version (2) ‖ u8 signature version (1: ML-DSA-44) ‖ u8 kind ‖ u64be issued_at_ms ‖
//! u64be expires_at_ms ‖ str server ‖ str account ‖ str device_id ‖ body ‖ signature
//!
//! body, kinds 0-2 (Basic, Persistent, Call):
//!   str sender ‖ str sender_name ‖ str token ‖ u8 has_text ‖ [32] text digest if has_text
//! body, kind 3 (MailboxCatchUp):
//!   u64be up_to
//! ```
//!
//! `str` is a u8 length and UTF-8. The signature covers every byte before it, under the context
//! `NOTICE_CONTEXT`. Naming the device and the expiry is what stops a notice being shown on another
//! device, or after it expired. The signature version lets a later algorithm (FN-DSA-1024, once
//! FIPS 206 is final) replace this one without a new format.

use ml_dsa::{EncodedSignature, EncodedVerifyingKey, MlDsa44, Signature, VerifyingKey};

pub const NOTICE_VERSION: u8 = 2;
pub const SIGNATURE_ML_DSA_44: u8 = 1;
/// The ML-DSA context every wake notice is signed under: a signature by the wake key in any other
/// role never verifies as a notice.
pub const NOTICE_CONTEXT: &[u8] = b"citadel-wake-notice-v2";
pub const SIGNATURE_LEN: usize = 2420;
pub const VERIFYING_KEY_LEN: usize = 1312;

/// What a member's wake notice asks of the device.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WakeKind {
    Basic,
    Persistent,
    Call,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NoticeBody {
    /// A member woke this device (`WakeNotices::Send`).
    Wake {
        kind: WakeKind,
        sender: String,
        /// The sender's display name, as the server knows it: the only sender a notice can claim.
        sender_name: String,
        /// The wake link's token.
        token: String,
        /// The SHA-256 commitment to the sender's sealed text, when the notice carries some.
        text_digest: Option<[u8; 32]>,
    },
    /// Something waits in this device's mailbox up to `up_to`: fetch it.
    MailboxCatchUp { up_to: u64 },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notice {
    pub issued_at_ms: u64,
    pub expires_at_ms: u64,
    /// The server's host.
    pub server: String,
    /// The recipient's account.
    pub account: String,
    pub device_id: String,
    pub body: NoticeBody,
}

/// Why a notice was not accepted. A device treats it as no notice at all.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NoticeRefused {
    Malformed,
    UnknownVersion,
    BadSignature,
    OtherDevice,
    Expired,
}

const CATCH_UP: u8 = 3;

fn kind_byte(body: &NoticeBody) -> u8 {
    match body {
        NoticeBody::Wake {
            kind: WakeKind::Basic,
            ..
        } => 0,
        NoticeBody::Wake {
            kind: WakeKind::Persistent,
            ..
        } => 1,
        NoticeBody::Wake {
            kind: WakeKind::Call,
            ..
        } => 2,
        NoticeBody::MailboxCatchUp { .. } => CATCH_UP,
    }
}

fn wake_kind(byte: u8) -> Option<WakeKind> {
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

impl Notice {
    /// The bytes the signature covers.
    pub fn signed_part(&self) -> Result<Vec<u8>, String> {
        let mut out = vec![NOTICE_VERSION, SIGNATURE_ML_DSA_44, kind_byte(&self.body)];
        out.extend_from_slice(&self.issued_at_ms.to_be_bytes());
        out.extend_from_slice(&self.expires_at_ms.to_be_bytes());
        put_str(&mut out, &self.server, "server")?;
        put_str(&mut out, &self.account, "account")?;
        put_str(&mut out, &self.device_id, "device id")?;
        match &self.body {
            NoticeBody::Wake {
                sender,
                sender_name,
                token,
                text_digest,
                ..
            } => {
                put_str(&mut out, sender, "sender")?;
                put_str(&mut out, sender_name, "sender name")?;
                put_str(&mut out, token, "token")?;
                match text_digest {
                    None => out.push(0),
                    Some(digest) => {
                        out.push(1);
                        out.extend_from_slice(digest);
                    }
                }
            }
            NoticeBody::MailboxCatchUp { up_to } => out.extend_from_slice(&up_to.to_be_bytes()),
        }
        Ok(out)
    }

    /// The notice and its signature, as a device receives it. `sign` signs under `NOTICE_CONTEXT`
    /// (the server's wake key: citadel-workspace-server-kernel `wake_notices::signer`).
    pub fn sign(
        &self,
        sign: impl FnOnce(&[u8]) -> Result<Vec<u8>, String>,
    ) -> Result<Vec<u8>, String> {
        let mut out = self.signed_part()?;
        let signature = sign(&out)?;
        if signature.len() != SIGNATURE_LEN {
            return Err(format!(
                "a notice's signature is {SIGNATURE_LEN} bytes, not {}",
                signature.len()
            ));
        }
        out.extend(signature);
        Ok(out)
    }

    /// The notice in `bytes`, if `verifying_key` signed it for `device_id` and it is live at
    /// `now_ms`. What a device does before it acts on anything a push says.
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

/// Whether `signature` is `verifying_key`'s over `message`, as a wake notice.
pub fn verify(verifying_key: &[u8], message: &[u8], signature: &[u8]) -> bool {
    let Ok(key) = EncodedVerifyingKey::<MlDsa44>::try_from(verifying_key) else {
        return false;
    };
    let Ok(encoded) = EncodedSignature::<MlDsa44>::try_from(signature) else {
        return false;
    };
    let Some(signature) = Signature::<MlDsa44>::decode(&encoded) else {
        return false;
    };
    VerifyingKey::<MlDsa44>::decode(&key).verify_with_context(message, NOTICE_CONTEXT, &signature)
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

fn parse(signed: &[u8]) -> Option<Notice> {
    let mut r = Reader(signed.get(2..)?);
    let kind = r.u8()?;
    let issued_at_ms = r.u64()?;
    let expires_at_ms = r.u64()?;
    let [server, account, device_id] = [r.str()?, r.str()?, r.str()?];
    let body = if kind == CATCH_UP {
        NoticeBody::MailboxCatchUp { up_to: r.u64()? }
    } else {
        let kind = wake_kind(kind)?;
        let [sender, sender_name, token] = [r.str()?, r.str()?, r.str()?];
        let text_digest = match r.u8()? {
            0 => None,
            1 => Some(r.take(32)?.try_into().ok()?),
            _ => return None,
        };
        NoticeBody::Wake {
            kind,
            sender,
            sender_name,
            token,
            text_digest,
        }
    };
    r.0.is_empty().then_some(Notice {
        issued_at_ms,
        expires_at_ms,
        server,
        account,
        device_id,
        body,
    })
}

#[cfg(test)]
mod tests;
