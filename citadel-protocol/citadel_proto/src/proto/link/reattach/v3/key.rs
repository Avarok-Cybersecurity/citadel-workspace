//! A session's resume key (WIRE.md §4, `RESUME_KEY`). After a SUCCESS that issued a challenge, the
//! client makes a fresh FN-DSA key for the session, keeps the signing half in memory, and sends
//! the verifying half sealed on the primary stream, where it is journaled like every frame and so
//! survives a drop. The server registers it once; from then on the session resumes only by v3.

use super::admission::ResumeKey;
use super::chain::Challenge;
use super::client::ClientResume;
use super::transcript::generate;
use super::wire::{ResumeSigScheme, ResumptionChallenge};
use crate::proto::link::ResponderId;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet_crafter;
use crate::proto::packet_crafter::peer_cmd::C2S_IDENTITY_CID;
use crate::proto::session::CitadelSession;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::NetworkError;
use citadel_user::serialization::SyncIO;

/// A keep-alive's `cmd_aux` for a resume key; after `LINK_ACK` (3).
pub(crate) const RESUME_KEY: u8 = 4;

/// The scheme a new session's key is made under.
const SCHEME: ResumeSigScheme = ResumeSigScheme::FnDsa512Pornin03;

/// Client, at a SUCCESS: when the server issued `challenge` under `server`, the session resumes by
/// v3 from here. Without both, it heals as v2 does.
pub(crate) fn on_success<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    challenge: Option<ResumptionChallenge>,
    server: Option<ResponderId>,
) -> Result<(), NetworkError> {
    let (Some(challenge), Some(server)) = (challenge, server) else {
        return Ok(());
    };
    let (key, signing) = generate(SCHEME)?;
    let body = key
        .serialize_to_vector()
        .map_err(|err| NetworkError::msg(err.into_string()))?;
    send(session, None, RESUME_KEY, Carried::Body(&body))?;
    *session.link.resume() = Some(ClientResume::new(
        server,
        // Drawn, not derived from a ratchet: it asks for no version.
        (Challenge(challenge.c0), 0),
        SCHEME,
        signing,
    ));
    Ok(())
}

/// What a v3 keep-alive carries: a sealed body, or only its `context_info` (a chain index).
pub(super) enum Carried<'a> {
    Body(&'a [u8]),
    Context(u64),
}

/// Queues a sealed keep-alive `cmd_aux` on the primary stream, under `ratchet`, or the latest C2S
/// version when none is given. Keep-alives are journaled, so it survives a drop.
pub(super) fn send<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    ratchet: Option<&R>,
    cmd_aux: u8,
    carried: Carried<'_>,
) -> Result<(), NetworkError> {
    let state = inner_state!(session.state_container);
    let security_level = state
        .session_security_settings
        .as_ref()
        .map(|settings| settings.security_level)
        .ok_or_else(|| NetworkError::msg("a connected session has no security settings"))?;
    let ratchet = match ratchet {
        Some(ratchet) => ratchet.clone(),
        None => state
            .get_virtual_connection_crypto(C2S_IDENTITY_CID)
            .and_then(|crypto| crypto.get_ratchet(None))
            .ok_or_else(|| NetworkError::msg("a connected session has no C2S ratchet"))?,
    };
    let stream = session
        .to_primary_stream
        .as_ref()
        .ok_or_else(|| NetworkError::msg("a connected session has no primary stream"))?;
    let now = session.time_tracker.get_global_time_ns();
    let packet = match carried {
        Carried::Body(body) => packet_crafter::keep_alive::craft_keep_alive_packet_carrying(
            &ratchet,
            now,
            security_level,
            cmd_aux,
            body,
        ),
        Carried::Context(context) => packet_crafter::keep_alive::craft_keep_alive_packet_with(
            &ratchet,
            now,
            security_level,
            cmd_aux,
            u128::from(context),
        ),
    };
    stream.unbounded_send(packet).map_err(|err| {
        NetworkError::msg(format!("keep-alive {cmd_aux} could not be queued: {err}"))
    })
}

/// Server, on a `RESUME_KEY`: registers it for the session, once. A second, or one for a session
/// issued no challenge, is ignored.
pub(crate) fn received<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>, body: &[u8]) {
    let (Some(key), Some(token)) = (session.session_key(), session.resume.get().issued()) else {
        return;
    };
    let Ok(resume_key) = ResumeKey::deserialize_from_vector(body) else {
        log::warn!(target: "citadel", "C2S session {}'s resume key did not decode; ignored", key.cid);
        return;
    };
    if !session
        .session_manager
        .register_resume_key(&key, &token, resume_key)
    {
        log::warn!(target: "citadel", "C2S session {}'s resume key was not registered: none was issued, or one already was", key.cid);
    }
}
