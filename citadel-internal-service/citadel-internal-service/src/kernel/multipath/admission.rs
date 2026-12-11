//! Which of an account's listed devices a sender seals to (`DeviceCrypto::admit`): each one's
//! published mailbox key must verify under the account's pinned identity (certificate, device
//! signature, and the account's revocation list), whatever the server says.
//!
//! The list judged against is the newest seen for the account: the one kept (pinned with the
//! identity, or this account's own standing) or the one the server served with the listing,
//! whichever is newer. A served list that is older than the one kept is what a server hiding a
//! revocation serves, and refuses the listing; so does one that does not verify. A server that
//! serves no list hides nothing the sender already holds. Pure.

use citadel_multipath::path::{DeviceEntry, SignedRevocations};
use citadel_multipath::state::{Admission, CryptoError, Unverified};
use citadel_multipath::Cid;
use citadel_sdk::prelude::device_cert::RevocationList;
use citadel_user::device_cert_mailbox::{MailboxKeyRefusal, PublishedMailboxKey};
use citadel_user::serialization::SyncIO;

/// The list to judge against, and whether it is the served one, newer than the one kept.
pub(crate) fn newest(
    identity: &[u8],
    kept: Option<RevocationList>,
    served: Option<&SignedRevocations>,
) -> Result<(Option<RevocationList>, bool), CryptoError> {
    let Some(served) = served else {
        return Ok((kept, false));
    };
    let served = RevocationList::deserialize_from_vector(&served.0)
        .map_err(|_| CryptoError::RevocationsUnverified)?;
    served
        .verify(identity)
        .map_err(|_| CryptoError::RevocationsUnverified)?;
    match kept {
        None => Ok((Some(served), true)),
        Some(kept) if kept == served => Ok((Some(kept), false)),
        Some(kept) if served.epoch > kept.epoch => Ok((Some(served), true)),
        // Older, or another list at the same epoch: either way not what the account published
        // last, as far as this sender knows.
        Some(kept) => Err(CryptoError::StaleRevocations {
            kept: kept.epoch,
            served: served.epoch,
        }),
    }
}

/// Whether `entry`, listed for `cid`, is a device of that account that may be sealed to.
pub(crate) fn judge(
    cid: Cid,
    identity: &[u8],
    list: Option<&RevocationList>,
    entry: &DeviceEntry,
) -> Admission {
    if entry.device.cid != cid {
        return Err(Unverified::Certificate);
    }
    let published =
        PublishedMailboxKey::from_bytes(&entry.key.0).map_err(|_| Unverified::Malformed)?;
    published
        .verify(identity, list, &entry.device.device)
        .map_err(|refusal| match refusal {
            MailboxKeyRefusal::Malformed => Unverified::Malformed,
            MailboxKeyRefusal::BadCertificate(_) | MailboxKeyRefusal::OtherDevice => {
                Unverified::Certificate
            }
            MailboxKeyRefusal::Revoked => Unverified::Revoked,
            MailboxKeyRefusal::BadSignature(_) => Unverified::MailboxKey,
        })
}

/// The bytes a server serves `list` as (`SignedRevocations`), and a sender decodes.
pub fn serve_revocations(list: &RevocationList) -> Result<SignedRevocations, String> {
    list.serialize_to_vector()
        .map(SignedRevocations)
        .map_err(|err| format!("the revocation list did not encode: {err}"))
}
