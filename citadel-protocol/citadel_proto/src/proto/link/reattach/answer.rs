//! The server's answer to a reattach, in the form its client reads, and the client's check of it.
//! Since `REATTACH_INTEGRITY_SINCE` a success is sealed under the ratchet the proof opened under
//! ([`seal_answer`]), so the count it carries cannot be rewritten on the way.

use super::{
    answer_opens, seal_answer, Integrity, ReattachAnswer, ReattachBinding, ReattachRefusal,
    Reattached, SealedReattached,
};
use citadel_crypt::ratchets::Ratchet;
use citadel_io::NetworkError;

/// The answer `reattached` takes to a client that reads `integrity`: sealed under `ratchet`, the
/// version its proof opened under, unless the client is older than the seal.
pub(crate) fn answer<R: Ratchet>(
    ratchet: &R,
    integrity: Integrity,
    binding: &ReattachBinding,
    reattached: Reattached,
) -> Result<ReattachAnswer, NetworkError> {
    Ok(match integrity {
        Integrity::CountsUnbound => ReattachAnswer::Reattached(reattached),
        Integrity::Whole => ReattachAnswer::Sealed(SealedReattached {
            seal: seal_answer(ratchet, binding, &reattached)?,
            reattached,
        }),
    })
}

/// The server's `answer` to `binding`, taken only in the form this session's server sends
/// (`integrity`): a success must be sealed under `ratchet`, the version the proof was sealed
/// under, when the server seals. `Err` drops the path; a refusal is read as it is, since a server
/// that no longer holds the session has nothing to seal it under.
pub(crate) fn authenticated<R: Ratchet>(
    answer: ReattachAnswer,
    ratchet: &R,
    integrity: Integrity,
    binding: &ReattachBinding,
) -> Result<Result<Reattached, ReattachRefusal>, NetworkError> {
    match (integrity, answer) {
        (_, ReattachAnswer::Refused(refused)) => Ok(Err(refused.reason)),
        (Integrity::CountsUnbound, ReattachAnswer::Reattached(reattached)) => Ok(Ok(reattached)),
        (Integrity::Whole, ReattachAnswer::Sealed(sealed))
            if answer_opens(ratchet, binding, &sealed.reattached, &sealed.seal) =>
        {
            Ok(Ok(sealed.reattached))
        }
        (integrity, answer) => Err(NetworkError::msg(format!(
            "the server's answer to the reattach did not authenticate ({integrity:?}, {}): dropping the path",
            match answer {
                ReattachAnswer::Reattached(_) => "unsealed",
                ReattachAnswer::Sealed(_) => "sealed",
                ReattachAnswer::Refused(_) => "refused",
            }
        ))),
    }
}
