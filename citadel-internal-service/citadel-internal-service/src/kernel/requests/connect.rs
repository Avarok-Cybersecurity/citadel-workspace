//! C2S Connection Handler
//!
//! ## Protocol Semantics (CRITICAL)
//!
//! ### C2S (Client-to-Server)
//! - **Registration**: ONE-TIME per user. Creates permanent CID. Persisted in backend.
//! - **Connection**: Can happen MANY TIMES after registration. Reuses existing CID.
//! - **No re-registration**: The protocol has NO notion of re-registering a user.
//!
//! ### P2P (Peer-to-Peer)
//! - **Registration**: ONE-TIME per peer pair. Consent to communicate. Persisted.
//! - **Connection**: Can happen MANY TIMES after P2P registration.
//! - **No re-registration**: The protocol has NO notion of re-registering peers.
//!
//! ### Key Insight
//! If a user gets a NEW CID after reconnection, it means a NEW ACCOUNT was registered.
//! CID is PERMANENT per account - not per session.
//!
//! ### Connect vs Register
//! - `register.rs` → `remote.register()` → Creates NEW account with NEW CID
//! - `connect.rs` (this file) → `remote.connect()` → Connects to EXISTING account, SAME CID

use crate::kernel::credential_fingerprint;
use crate::kernel::handover::THIS_AGENT;
use crate::kernel::reconnect::policy::{classify, FailureKind};
use crate::kernel::reconnect::sign_in::{self, SignIn};
use crate::kernel::reconnect::LinkState;
use crate::kernel::requests::peer::end_session::asked;
use crate::kernel::requests::{connect_open, HandledRequestResult};
use crate::kernel::revfs_seed;
use crate::kernel::sign_in as pq_sign_in;
use crate::kernel::sign_in::factors;
use crate::kernel::sign_in::key_relay::Asker;
use crate::kernel::sign_in::proof::{Presented, Verdict, KEY_NEEDED};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    ConnectFailure, InternalServiceRequest, InternalServiceResponse, LeaseHolder, RecoveryRootState,
};
use citadel_sdk::prelude::{
    AuthenticationRequest, ProtocolRemoteExt, Ratchet, SecBuffer, SessionScope,
};
use uuid::Uuid;

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::Connect {
        request_id,
        username,
        password,
        security_key,
        recovery_phrase,
        admission_token,
        resume_lifetime_s,
        connect_mode,
        udp_mode,
        keep_alive_timeout,
        session_security_settings,
        server_password,
        server_address,
    } = request
    else {
        unreachable!("Should never happen if programmed properly")
    };
    // An empty or malformed address is refused here too, as an invalid server.
    // Only the account with this username on THIS server (account_server.rs), before anything is dialled.
    if let Err(refusal) = crate::kernel::account_server::check(
        this.remote(),
        &username,
        &server_address,
        &this.tenant_hosts,
    )
    .await
    {
        citadel_sdk::logging::warn!(target: "citadel", "[Connect] REFUSED {} for {}: {:?}", username, server_address, refusal);
        let response = refusal.into_response(&username, &server_address, request_id);
        return Some(HandledRequestResult { response, uuid });
    }
    // The phrase is bound to the account's server, which the check above has just confirmed
    // is the one named: read before anything is dialled, so a mistyped word is answered at once.
    let recovery_phrase = match recovery_phrase {
        None => None,
        Some(typed) => match read_phrase(this, &username, &typed).await {
            Ok(phrase) => Some(phrase),
            Err(message) => {
                let response = connect_open::refused(message, request_id);
                return Some(HandledRequestResult { response, uuid });
            }
        },
    };
    // The account's RE-VFS key, before anything is dialled: a session without it could store
    // nothing, and a refusal after the SDK connect would leave that SDK session behind. A
    // device that holds the account but no root for it takes the phrase's, once the server has
    // accepted the phrase (`unrooted`, stored after the sign-in).
    // An installed agent that signs in with a key a browser gave back takes it too.
    let vault = this.revfs_vault.get();
    let rootless = recovery_phrase.is_some() && takes_the_phrase(this, &username).await;
    let held = revfs_seed::session_key(vault, this.remote(), &username).await;
    let (revfs_key, unrooted) = match held {
        Ok(key) if !rootless => (key, None),
        held => {
            let no_root = matches!(&held, Err(err) if err == revfs_seed::NO_ROOT);
            let phrase = recovery_phrase.as_ref().filter(|_| rootless || no_root);
            let taken = match (phrase, held) {
                (Some(phrase), _) => revfs_seed::phrase_key(this.remote(), &username, phrase)
                    .map(|key| (key, Some(*phrase.seed().as_bytes()))),
                (None, held) => held.map(|key| (key, None)),
            };
            match taken {
                Ok(taken) => taken,
                Err(err) => return Some(no_revfs_key(&username, err, request_id, uuid)),
            }
        }
    };
    let unrooted = unrooted.map(zeroize::Zeroizing::new);
    let phrase_shown = recovery_phrase
        .as_ref()
        .and_then(|phrase| credential_fingerprint::of_phrase(&username, phrase));
    let connect_mode = crate::kernel::requests::connect_mode::server_connect_mode(
        connect_mode,
        crate::kernel::requests::connect_mode::LoginOrigin::UserSignIn,
    );
    let remote = this.remote();

    // GUARD 1: Prevent duplicate concurrent connection attempts for same username
    // This fixes TOCTOU race conditions where two Connect requests arrive simultaneously
    {
        let mut connecting = this.connecting_usernames.lock();
        if connecting.contains(&username) {
            citadel_sdk::logging::warn!(target: "citadel", "[Connect] BLOCKED: Connection already in progress for user {}", username);
            let response = InternalServiceResponse::ConnectFailure(ConnectFailure::new(
                0,
                Some(request_id),
                format!("Connection already in progress for user {}", username),
                true,
            ));
            return Some(HandledRequestResult { response, uuid });
        }
        connecting.insert(username.clone());
    }

    // Helper to cleanup connecting_usernames on function exit
    let cleanup_username = |this: &CitadelWorkspaceService<T, R>, username: &str| {
        this.connecting_usernames.lock().remove(username);
    };

    let nothing_offered = password.is_none() && recovery_phrase.is_none() && !security_key;

    // GUARD 2: Session reuse check - prevent duplicate SDK sessions for same username
    // This prevents the race condition where ClaimSession + second Connect resets ratchet
    let existing_cid = {
        let lock = this.server_connection_map.read();
        lock.iter()
            .find(|(_, conn)| conn.username == username)
            .map(|(cid, conn)| (*cid, conn.link))
    };

    if let Some((cid, link)) = existing_cid {
        citadel_sdk::logging::info!(target: "citadel", "[Connect] Found existing session {} for user {}, checking SDK...", cid, username);

        // A session the agent is reconnecting is not in the SDK by design, so the SDK is
        // asked only about the others.
        let sdk_holds = match link {
            LinkState::Reconnecting | LinkState::SigningIn => false,
            LinkState::Up | LinkState::Ending => match asked(remote.sessions()).await {
                Ok(sessions) => sessions.sessions.iter().any(|sess| sess.cid == cid),
                Err(e) => {
                    // A FAILED query is not an empty answer. This assumed
                    // "inactive", and the branch that assumption reaches is
                    // destructive: it removes the map entry, prunes CID-scoped
                    // state, and then runs the SDK connect against a session the
                    // SDK may still hold -- the ratchet reset the
                    // SessionAlreadyActive branch exists to prevent. Refuse and
                    // let the caller retry; a transient stream error must not
                    // cost the user a live session.
                    citadel_sdk::logging::warn!(target: "citadel", "[Connect] Failed to query SDK sessions: {}; refusing rather than assuming the session is gone", e);
                    cleanup_username(this, &username);
                    let response = InternalServiceResponse::ConnectFailure(ConnectFailure::new(
                        cid,
                        Some(request_id),
                        format!(
                            "Could not determine whether session {} is still active: {}. \
                         Nothing was changed; try again.",
                            cid, e
                        ),
                        true,
                    ));
                    return Some(HandledRequestResult { response, uuid });
                }
            },
        };
        let tracked = sign_in::tracked(link, sdk_holds);

        if nothing_offered
            && tracked != sign_in::Tracked::Stale
            && connect_open::attached(this, cid, uuid)
        {
            cleanup_username(this, &username);
            let response = connect_open::already_active(cid, &username, request_id);
            return Some(HandledRequestResult { response, uuid });
        }

        // The caller proves the sign-in before being handed a tracked session: neither branch
        // that does so reaches the SDK's connect, so nothing else looks at what they typed, and
        // connecting again here would reset the ratchet the live branch exists to protect. What
        // the agent did not record, the server judges over the session itself
        // (kernel/sign_in/proof.rs). A takeover stops the reconnect first, so a wrong password
        // must not get that far either.
        let verdict = match tracked {
            sign_in::Tracked::Stale => Verdict::Refused,
            sign_in::Tracked::Live | sign_in::Tracked::Reconnecting => {
                let presented = Presented {
                    password: password.clone(),
                    security_key,
                    phrase: phrase_shown.clone(),
                };
                this.judge(cid, uuid, request_id, presented)
                    .await
                    .unwrap_or(Verdict::Refused)
            }
        };

        match sign_in::on_sign_in(tracked, verdict == Verdict::Proven) {
            SignIn::Refuse => {
                citadel_sdk::logging::warn!(target: "citadel", "[Connect] REFUSED reuse of session {} for user {}: its sign-in was not proven", cid, username);
                cleanup_username(this, &username);
                // Deliberately the same message a wrong password on a fresh
                // account gets, and no CID: telling the caller that a session
                // exists for this username would make the handler an oracle for
                // who is signed in on this agent.
                let unchecked = matches!(verdict, Verdict::Unchecked(_));
                let response = InternalServiceResponse::ConnectFailure(ConnectFailure::new(
                    0,
                    Some(request_id),
                    match verdict {
                        Verdict::KeyNeeded => KEY_NEEDED.to_string(),
                        Verdict::Unchecked(why) => why,
                        Verdict::Proven | Verdict::Refused => {
                            "Invalid username or password".to_string()
                        }
                    },
                    unchecked,
                ));
                return Some(HandledRequestResult { response, uuid });
            }
            SignIn::AlreadyActive => {
                citadel_sdk::logging::info!(target: "citadel", "[Connect] Session {} already active for user {} - returning SessionAlreadyActive", cid, username);
                let response =
                    connect_open::hand_over(this, cid, uuid, &username, request_id).await;
                cleanup_username(this, &username);
                return Some(HandledRequestResult { response, uuid });
            }
            SignIn::TakeOverReconnect => {
                citadel_sdk::logging::info!(target: "citadel", "[Connect] Session {} for user {} is reconnecting; the sign-in takes it over", cid, username);
                let credentials = crate::kernel::reconnect::Credentials {
                    reauth: pq_sign_in::kept(SessionScope::Full, false, password, None, None)
                        .reauth,
                    connect_mode,
                    udp_mode,
                    keep_alive_timeout,
                    session_security_settings,
                    server_password,
                    connect_request_id: request_id,
                };
                let response = crate::kernel::reconnect::takeover::take_over(
                    this,
                    cid,
                    uuid,
                    request_id,
                    username.clone(),
                    credentials,
                )
                .await;
                cleanup_username(this, &username);
                return Some(HandledRequestResult { response, uuid });
            }
            SignIn::ReplaceStale => {
                // Internal has session but SDK doesn't - clean up stale state
                citadel_sdk::logging::info!(target: "citadel", "[Connect] Clearing stale session {} for user {} (SDK session disconnected)", cid, username);
                this.server_connection_map.write().remove(&cid);
                this.prune_cid_scoped_state(cid, None);
                #[cfg(feature = "vpn")]
                crate::kernel::vpn::drive::session_away(this, cid);
                // Allow SDK protocol layer to stabilize after stale session cleanup
                citadel_io::time::sleep(std::time::Duration::from_millis(200)).await;
            }
        }
    }

    // Save username for cleanup (will be moved into SDK connect)
    let username_for_cleanup = username.clone();
    let asker = Asker {
        audience: vec![uuid],
        cid: 0,
        request_id,
    };
    // An account this device enrolled in signs in with its device key when the window offers
    // nothing else (kernel/pairing), and the key brings any full session of it back.
    let enrolled = match crate::kernel::pairing::enrolled_sign_in(this, &username) {
        Ok(device) => device,
        Err(message) if nothing_offered => {
            cleanup_username(this, &username_for_cleanup);
            let response = connect_open::refused(message, request_id);
            return Some(HandledRequestResult { response, uuid });
        }
        Err(message) => {
            citadel_sdk::logging::warn!(target: "citadel", "[Connect] {message}");
            None
        }
    };
    let device = enrolled.clone().filter(|_| nothing_offered);
    let (challenges, clients) = (&this.key_challenges, &this.tx_to_localhost_clients);
    let (factors, underway) = factors::begin(
        challenges,
        clients,
        asker,
        factors::Offer {
            password: password.clone(),
            security_key,
            recovery_phrase,
            admission: admission_token,
            resume_lifetime_s,
            device,
        },
    );

    // The server prompts the session to restore its groups as soon as the sign-in succeeds,
    // before the session is recorded: the node's key source answers with this key until then.
    let dialled_cid = remote
        .account_manager()
        .get_persistence_handler()
        .get_cid_by_username(&username);
    let _dialing = this.revfs_dialing.publish(dialled_cid, revfs_key.clone());

    // Proceed with new connection (no existing session or stale session was cleaned)
    let connected = remote
        .connect(
            AuthenticationRequest::sign_in(username, factors),
            connect_mode,
            udp_mode,
            keep_alive_timeout,
            session_security_settings,
            server_password.clone(),
            this.server_certificate,
        )
        .await;
    match this.server_dialled(connected) {
        Ok(conn_success) => {
            let cid = conn_success.cid;
            citadel_sdk::logging::info!(target: "citadel", "[Connect] SUCCESS: cid={}", cid);

            // A `GetActiveSessions` subscription stood here, between the
            // successful SDK connect and building the `Connection`, so
            // `ConnectSuccess` waited on it. It was labelled DEBUG and its only
            // consumer was the `info!` that printed the result.
            //
            // Its `.next().await` was UNBOUNDED. Every other SDK query in this
            // tree carries a limit -- PEER_LIST_TIMEOUT, PEER_SEND_TIMEOUT, the
            // 30s connect_to_peer_custom -- and a subscription that never
            // yields would have left login permanently unanswered, with the last
            // log line reading "Querying active sessions after connect...",
            // which reads as an SDK connect failure rather than as a discarded
            // debug query.
            //
            // The liveness check that is actually used elsewhere is
            // `remote.sessions()`, which does not go through a subscription.

            let scope = underway.scope;
            let granted = conn_success.resume.clone();
            let resume_max_lifetime_s = conn_success
                .resume_max_lifetime_s
                .map(|secs| u32::try_from(secs).unwrap_or(u32::MAX));
            let kept = underway.finish(password.clone(), granted.clone(), enrolled);
            let reconnect_credentials = crate::kernel::reconnect::Credentials {
                reauth: kept.reauth,
                connect_mode,
                udp_mode,
                keep_alive_timeout,
                session_security_settings,
                server_password,
                connect_request_id: request_id,
            };
            let installed = super::connect_install::install(
                this,
                conn_success,
                super::connect_install::Install {
                    uuid,
                    scope,
                    attach_tokens: Default::default(),
                    opened_by: phrase_shown.filter(|_| scope == SessionScope::Recovery),
                    credentials: reconnect_credentials,
                    proved_alone: kept.proved_alone,
                    held: granted,
                    resume_max_lifetime_s,
                    revfs_key,
                    unrooted,
                },
            )
            .await;
            cleanup_username(this, &username_for_cleanup);
            let (super::connect_install::Installed::Recorded(response)
            | super::connect_install::Installed::Refused(response)) = installed;
            Some(HandledRequestResult { response, uuid })
        }

        Err(err) => {
            let kind = classify(err.code, &err.to_string());
            let retryable = kind != FailureKind::Refused;
            let (reason, challenge) = (
                pq_sign_in::failure_reason(err.code),
                pq_sign_in::admission_challenge(&err),
            );
            let response = InternalServiceResponse::ConnectFailure(
                ConnectFailure::new(0, Some(request_id), err.into_string(), retryable)
                    .because(reason)
                    .challenged(challenge),
            );

            cleanup_username(this, &username_for_cleanup);
            Some(HandledRequestResult { response, uuid })
        }
    }
}

/// Whether a phrase typed for `username` becomes the account's root here: on an installed agent
/// that opens none. A browser keeps the file key only (kernel/handover/roots_port.rs).
async fn takes_the_phrase<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    username: &str,
) -> bool {
    let remote = this.remote();
    let accounts = remote.account_manager().get_persistence_handler();
    let cid = accounts.get_cid_by_username(username);
    let state = revfs_seed::root_state(this.revfs_vault.get(), remote, cid).await;
    THIS_AGENT == LeaseHolder::InstalledAgent
        && state == Ok(RecoveryRootState::ElsewhereOnThisDevice)
}

fn no_revfs_key(username: &str, err: String, request_id: Uuid, uuid: Uuid) -> HandledRequestResult {
    citadel_sdk::logging::warn!(target: "citadel", "[Connect] REFUSED {}: no RE-VFS key: {}", username, err);
    let response = InternalServiceResponse::ConnectFailure(ConnectFailure::new(
        0,
        Some(request_id),
        format!("The account's storage key is unavailable: {err}"),
        false,
    ));
    HandledRequestResult { response, uuid }
}

/// The typed phrase, bound to the canonical domain of `username`'s server on this agent.
async fn read_phrase<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    username: &str,
    typed: &SecBuffer,
) -> Result<citadel_sdk::prelude::RecoveryPhrase, String> {
    let remote = this.remote();
    let cid = remote
        .account_manager()
        .get_persistence_handler()
        .get_cid_by_username(username);
    let domain = crate::kernel::recovery_domain::of_account(remote, cid).await?;
    crate::kernel::sign_in::phrase::read(typed, &domain)
}
