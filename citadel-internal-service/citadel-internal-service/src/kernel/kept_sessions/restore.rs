//! At start, each kept session signed in again with its resume credential: no password, and
//! nobody to ask. The session is recorded with no window attached, as one a closed tab left; the
//! page claims it as it claims any such session (`ClaimSession`).

use super::record::{self, KeptSession};
use crate::kernel::attach_tokens::AttachTokens;
use crate::kernel::reconnect::policy::{self, FailureKind, Next};
use crate::kernel::requests::connect_install::{self, Install, Installed};
use crate::kernel::requests::connect_mode::{server_connect_mode, LoginOrigin};
use crate::kernel::resume::wall_clock_ms;
use crate::kernel::revfs_seed;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::FailureReason;
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{
    AuthenticationRequest, ProtocolRemoteExt, Ratchet, SessionScope, SignInFactors,
};
use uuid::Uuid;
use web_time::Instant;

const LOG: &str = "citadel::kept_sessions";

/// Signs every kept session in again, each on its own task. Does nothing for a service with
/// no shelf.
pub(crate) fn restore_kept_sessions<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) {
    let Some(kept) = this.kept_sessions.clone() else {
        return;
    };
    let this = this.clone();
    drop(crate::rt::spawn(async move {
        let records = match kept.shelf.load_all().await {
            Ok(records) => records,
            Err(err) => {
                return warn!(target: LOG, "[Kept sessions] could not read the shelf: {err}")
            }
        };
        info!(target: LOG, "[Kept sessions] {} to sign in again", records.len());
        for (cid, bytes) in records {
            match record::read(&bytes) {
                Ok(session) => {
                    let this = this.clone();
                    drop(crate::rt::spawn(
                        async move { restore(&this, session).await },
                    ));
                }
                Err(err) => {
                    warn!(target: LOG, "[Kept sessions] {cid}: dropping an unreadable record: {err}");
                    this.forget_kept_session(cid);
                }
            }
        }
    }));
}

/// Signs in one session another agent on this device kept (kernel/handover), on its own task.
pub(crate) fn restore_handed_over<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    session: KeptSession,
) {
    let this = this.clone();
    drop(crate::rt::spawn(
        async move { restore(&this, session).await },
    ));
}

async fn restore<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    session: KeptSession,
) {
    let cid = session.cid;
    if session.credential.expired_at(wall_clock_ms()) {
        info!(target: LOG, "[Kept sessions] {cid}: its resume credential has expired; the user signs in");
        // Said before the record goes: the page waits on this account until it hears of it.
        this.signed_out.record(
            cid,
            session.username.clone(),
            "The time this device stays signed in has run out".into(),
            Some(FailureReason::ResumeCredentialExpired),
        );
        return this.forget_kept_session(cid);
    }
    if !this
        .connecting_usernames
        .lock()
        .insert(session.username.clone())
    {
        return info!(target: LOG, "[Kept sessions] {cid}: a sign-in is already under way");
    }
    let username = session.username.clone();
    restore_claimed(this, session).await;
    this.connecting_usernames.lock().remove(&username);
}

/// Retries as a reconnect does (reconnect/policy.rs): a server not reachable yet, or one still
/// holding the session the reload left, is waited out; a refusal ends the kept session.
async fn restore_claimed<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    session: KeptSession,
) {
    let cid = session.cid;
    let remote = this.remote();
    let revfs_key = match revfs_seed::session_key(this.revfs_vault.get(), remote, &session.username)
        .await
    {
        Ok(key) => key,
        Err(err) => {
            return warn!(target: LOG, "[Kept sessions] {cid}: no RE-VFS key, not signed in again: {err}")
        }
    };
    let reconnect = this
        .reconnect_policy
        .for_keep_alive(session.credentials.keep_alive_timeout);
    let started = Instant::now();
    let mut attempt: u32 = 0;
    loop {
        let _dialing = this.revfs_dialing.publish(cid, revfs_key.clone());
        let credentials = &session.credentials;
        let connected = remote
            .connect(
                AuthenticationRequest::sign_in(
                    session.username.clone(),
                    SignInFactors::resume(session.credential.clone()),
                ),
                server_connect_mode(credentials.connect_mode, LoginOrigin::AutomaticReconnect),
                credentials.udp_mode,
                credentials.keep_alive_timeout,
                credentials.session_security_settings,
                credentials.server_password.clone(),
                this.server_certificate,
            )
            .await;
        let err = match this.server_dialled(connected) {
            Ok(connected) => {
                let resume_max_lifetime_s = connected
                    .resume_max_lifetime_s
                    .map(|secs| u32::try_from(secs).unwrap_or(u32::MAX));
                let installed = connect_install::install(
                    this,
                    connected,
                    Install {
                        uuid: Uuid::new_v4(),
                        scope: SessionScope::Full,
                        attach_tokens: AttachTokens::kept_held(session.held_tokens.clone()),
                        opened_by: None,
                        credentials: session.credentials.clone(),
                        proved_alone: None,
                        held: Some(session.credential.clone()),
                        resume_max_lifetime_s,
                        revfs_key,
                        unrooted: None,
                    },
                )
                .await;
                return match installed {
                    Installed::Recorded(_) => {
                        info!(target: LOG, "[Kept sessions] {cid}: signed in again with its resume credential")
                    }
                    Installed::Refused(failure) => {
                        warn!(target: LOG, "[Kept sessions] {cid}: signed in, but not recorded: {failure:?}")
                    }
                };
            }
            Err(err) => err,
        };
        let code = err.code;
        let message = err.into_string();
        let kind = policy::classify(code, &message);
        match reconnect.after_failure(attempt, started.elapsed(), kind) {
            Next::RetryAfter(delay) => {
                info!(target: LOG, "[Kept sessions] {cid}: attempt {attempt} failed ({kind:?}): {message}; again in {delay:?}");
                citadel_io::time::sleep(delay).await;
                attempt = attempt.saturating_add(1);
            }
            Next::GiveUp(why) => {
                warn!(target: LOG, "[Kept sessions] {cid}: gave up ({why:?}, {code:?}) after {message}");
                let reason_code = policy::refusal(code, &message).and_then(policy::refusal_reason);
                this.signed_out
                    .record(cid, session.username.clone(), message, reason_code);
                // An account this browser cannot reach keeps its credential: the installed
                // agent, or a server that later names a WebSocket URL, can still use it.
                if kind == FailureKind::Refused && reason_code != Some(FailureReason::NoWebEndpoint)
                {
                    this.forget_kept_session(cid);
                }
                return;
            }
        }
    }
}
