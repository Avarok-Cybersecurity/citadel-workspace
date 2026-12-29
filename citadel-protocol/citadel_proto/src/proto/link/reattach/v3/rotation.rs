//! The challenge's rotation on every rekey (DESIGN.md §3 "Rotate", WIRE.md §4). When a C2S rekey
//! lands, the server draws `r`, advances its link to `c_{n+1} = next(n+1, v, c_n, r, s_v)` and
//! sends `RESUME_CHALLENGE { n+1, r }` sealed under the new version `v`. The client derives the
//! same link from its own ratchet at `v` and answers `RESUME_CHALLENGE_ACK(n+1)`, which retires
//! `c_n`. Until then the server issues no further link, so an honest client is at most one behind.
//!
//! The acknowledgement names the resumes its client made over `c_n` and gave up on, in the one
//! message that retires `c_n`: nothing can part the two, so the server knows those frames before
//! `c_n` is a consumed link (`given_up`).

use super::chain::Challenge;
use super::client::DeferredLink;
use super::given_up::{named_to, GivenUp};
use super::key::{send, Carried};
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet_crafter::peer_cmd::C2S_IDENTITY_CID;
use crate::proto::session::CitadelSession;
use crate::proto::session_resume::random_bytes;
use citadel_crypt::ratchets::Ratchet;
use citadel_user::serialization::SyncIO;
use std::sync::atomic::Ordering;

/// A keep-alive's `cmd_aux` for the next link; after `RESUME_KEY` (4).
pub(crate) const RESUME_CHALLENGE: u8 = 5;
/// A keep-alive's `cmd_aux` for the client's acknowledgement of a link. Either `context_info` is
/// `n` and it has no body, or its body is [`ack_naming`]'s.
pub(crate) const RESUME_CHALLENGE_ACK: u8 = 6;

const INDEX_LEN: usize = std::mem::size_of::<u64>();

/// An acknowledgement's body when it names resumes: `n`, big-endian, then the list
/// ([`GivenUp::encoded`]).
fn ack_naming(n: u64, given_up: &GivenUp) -> Vec<u8> {
    let mut body = n.to_be_bytes().to_vec();
    body.extend_from_slice(&given_up.encoded());
    body
}

/// Reads an acknowledgement: `n` and the resumes it names. `None` when its body is not
/// [`ack_naming`]'s.
fn ack_read(context_info: u128, body: &[u8]) -> Option<(u64, GivenUp)> {
    if body.is_empty() {
        return Some((u64::try_from(context_info).ok()?, GivenUp::default()));
    }
    let (n, named) = body.split_first_chunk::<INDEX_LEN>()?;
    let given_up = GivenUp::decode(named)
        .ok()
        .filter(|list| !list.is_empty())?;
    Some((u64::from_be_bytes(*n), given_up))
}

#[derive(serde::Serialize, serde::Deserialize)]
struct NextLink {
    n: u64,
    r: [u8; 32],
}

/// Server, when a C2S rekey landed at `ratchet`: rotates the session's link and sends its
/// successor's inputs. A session issued no challenge, or whose last link is unacknowledged, does
/// not rotate.
pub(crate) fn server_rotates<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    ratchet: &R,
) {
    let (Some(key), Some(token)) = (session.session_key(), session.resume.get().issued()) else {
        return;
    };
    let s_v = match super::chain::exported(ratchet) {
        Ok(s_v) => s_v,
        Err(err) => {
            log::error!(target: "citadel", "C2S session {}'s link was not rotated: {err}", key.cid);
            return;
        }
    };
    let r = random_bytes::<32>();
    let v = ratchet.version();
    let Some(n) = session
        .session_manager
        .rotate_resumption(&key, &token, v, |n, c| c.next(n, v, &r, &s_v))
    else {
        return;
    };
    let sent = NextLink { n, r }
        .serialize_to_vector()
        .map_err(|err| citadel_io::NetworkError::msg(err.into_string()))
        .and_then(|body| {
            send(
                session,
                Some(ratchet),
                RESUME_CHALLENGE,
                Carried::Body(&body),
            )
        });
    if let Err(err) = sent {
        log::warn!(target: "citadel", "C2S session {}'s link {n} was not sent: {err}", key.cid);
    }
}

/// Client, on a `RESUME_CHALLENGE` opened under `ratchet`: advances to the link that follows its
/// own and acknowledges it. A link that does not follow the client's (one a resume superseded,
/// sent again after it) is ignored. While a resume is in flight the link is only kept: the resume
/// answers the link it read, which an acknowledgement would retire (SWAP.md §2, "The freeze").
/// The Migrate's flag is read under the lock that Migrate reads its link under.
pub(crate) fn client_received<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    body: &[u8],
    ratchet: &R,
) {
    let Ok(next) = NextLink::deserialize_from_vector(body) else {
        log::warn!(target: "citadel", "A resume challenge did not decode; ignored");
        return;
    };
    let link = DeferredLink {
        n: next.n,
        r: next.r,
        version: ratchet.version(),
    };
    {
        let mut resume = session.link.resume();
        let migrating = session.link.migrating().load(Ordering::SeqCst);
        if let Some(client) = resume.as_mut().filter(|c| migrating || c.redialling()) {
            client.deferred = Some(link);
            return;
        }
    }
    apply(session, link, ratchet);
}

/// Client, once its Migrate ended, however it ended.
pub(crate) fn client_migrate_ended<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>) {
    session.link.migrating().store(false, Ordering::SeqCst);
    client_applies_deferred(session);
}

/// Client, once a resume ended: the link a rotation sent meanwhile is applied if it still follows
/// the client's own. While a heal still waits for its answer it stays kept, whoever asks: a
/// committed heal moves the chain past it, and a v2 reattach asks again.
pub(crate) fn client_applies_deferred<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>) {
    let deferred = session
        .link
        .resume()
        .as_mut()
        .and_then(|client| client.take_deferred());
    let Some(link) = deferred else {
        return;
    };
    let ratchet = inner_state!(session.state_container)
        .get_virtual_connection_crypto(C2S_IDENTITY_CID)
        .and_then(|crypto| crypto.get_ratchet(Some(link.version)));
    match ratchet {
        Some(ratchet) => apply(session, link, &ratchet),
        None => {
            log::warn!(target: "citadel", "Resume link {}'s ratchet is gone; it waits for the next rotation", link.n)
        }
    }
}

fn apply<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    next: DeferredLink,
    ratchet: &R,
) {
    let names = named_to(inner_state!(session.state_container).adjacent_protocol_version);
    let given_up = {
        let mut resume = session.link.resume();
        let Some(client) = resume.as_mut().filter(|client| client.n + 1 == next.n) else {
            return;
        };
        let link: Challenge = match client.link.next_under(next.n, &next.r, ratchet) {
            Ok(link) => link,
            Err(err) => {
                log::error!(target: "citadel", "Resume link {} could not be derived: {err}", next.n);
                return;
            }
        };
        let made = client
            .made_over(client.n)
            .filter(|made| names && !made.is_empty());
        client.rotated(next.n, link, next.version);
        made
    };
    let naming = given_up.map(|given_up| ack_naming(next.n, &given_up));
    let ack = match naming.as_deref() {
        Some(body) => Carried::Body(body),
        None => Carried::Context(next.n),
    };
    if let Err(err) = send(session, Some(ratchet), RESUME_CHALLENGE_ACK, ack) {
        log::warn!(target: "citadel", "Resume link {}'s acknowledgement was not sent: {err}", next.n);
    }
}

/// Server, once a Migrate's freeze ended with a rekey held: the chain moves under the session's
/// latest ratchet, as the rekey would have moved it.
pub(crate) fn server_rotates_now<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>) {
    let latest = inner_state!(session.state_container)
        .get_virtual_connection_crypto(C2S_IDENTITY_CID)
        .and_then(|crypto| crypto.get_ratchet(None));
    match latest {
        Some(ratchet) => server_rotates(session, &ratchet),
        None => {
            log::warn!(target: "citadel", "A held rotation found no ratchet; the next rekey rotates")
        }
    }
}

/// Server, on a `RESUME_CHALLENGE_ACK` sealed under ratchet `version`: the client holds link `n`,
/// so its predecessor retires, and the resumes the client names are known from here on. One that
/// does not read retires nothing.
pub(crate) fn server_acknowledged<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    context_info: u128,
    body: &[u8],
    version: u32,
) {
    let (Some(key), Some(token)) = (session.session_key(), session.resume.get().issued()) else {
        return;
    };
    let Some((n, given_up)) = ack_read(context_info, body) else {
        log::warn!(target: "citadel", "C2S session {}'s link acknowledgement did not read; ignored", key.cid);
        return;
    };
    session
        .session_manager
        .resume_acknowledged(&key, &token, n, (&given_up, version));
}

#[cfg(test)]
#[path = "rotation_tests.rs"]
mod tests;
