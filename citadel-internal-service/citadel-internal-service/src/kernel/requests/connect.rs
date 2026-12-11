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

use crate::kernel::reconnect::sign_in::{self, SignIn};
use crate::kernel::reconnect::LinkState;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::revfs_seed;
use crate::kernel::sign_in as pq_sign_in;
use crate::kernel::sign_in::factors;
use crate::kernel::sign_in::key_relay::Asker;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    ConnectFailure, InternalServiceRequest, InternalServiceResponse,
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
    if let Err(refusal) =
        crate::kernel::account_server::check(this.remote(), &username, &server_address).await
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
                let response = InternalServiceResponse::ConnectFailure(ConnectFailure {
                    cid: 0,
                    message,
                    request_id: Some(request_id),
                    reason_code: None,
                    admission_challenge: None,
                });
                return Some(HandledRequestResult { response, uuid });
            }
        },
    };
    // The account's RE-VFS key, before anything is dialled: a session without it could store
    // nothing, and a refusal after the SDK connect would leave that SDK session behind. A
    // device that holds the account but no root for it takes the phrase's, once the server has
    // accepted the phrase (`unrooted`, stored after the sign-in).
    let (revfs_key, unrooted) = match crate::kernel::revfs_seed::session_key(
        this.revfs_vault.get(),
        this.remote(),
        &username,
    )
    .await
    {
        Ok(key) => (key, None),
        Err(err) => match recovery_phrase
            .as_ref()
            .filter(|_| err == revfs_seed::NO_ROOT)
        {
            Some(phrase) => match revfs_seed::phrase_key(this.remote(), &username, phrase) {
                Ok(key) => (key, Some(*phrase.seed().as_bytes())),
                Err(err) => return Some(no_revfs_key(&username, err, request_id, uuid)),
            },
            None => return Some(no_revfs_key(&username, err, request_id, uuid)),
        },
    };
    let unrooted = unrooted.map(zeroize::Zeroizing::new);
    let connect_mode = crate::kernel::requests::connect_mode::server_connect_mode(
        connect_mode,
        crate::kernel::requests::connect_mode::LoginOrigin::UserSignIn,
    );
    let remote = this.remote();

    // The SDK takes ownership of the password when it carries it to the server,
    // so the fingerprint has to be derived from a copy taken here.
    let password_for_fingerprint = password.clone();

    // GUARD 1: Prevent duplicate concurrent connection attempts for same username
    // This fixes TOCTOU race conditions where two Connect requests arrive simultaneously
    {
        let mut connecting = this.connecting_usernames.lock();
        if connecting.contains(&username) {
            citadel_sdk::logging::warn!(target: "citadel", "[Connect] BLOCKED: Connection already in progress for user {}", username);
            let response = InternalServiceResponse::ConnectFailure(ConnectFailure {
                cid: 0,
                message: format!("Connection already in progress for user {}", username),
                request_id: Some(request_id),
                reason_code: None,
                admission_challenge: None,
            });
            return Some(HandledRequestResult { response, uuid });
        }
        connecting.insert(username.clone());
    }

    // Helper to cleanup connecting_usernames on function exit
    let cleanup_username = |this: &CitadelWorkspaceService<T, R>, username: &str| {
        this.connecting_usernames.lock().remove(username);
    };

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
            LinkState::Up | LinkState::Ending => match remote.sessions().await {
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
                    citadel_sdk::logging::warn!(target: "citadel", "[Connect] Failed to query SDK sessions: {:?}; refusing rather than assuming the session is gone", e);
                    cleanup_username(this, &username);
                    let response = InternalServiceResponse::ConnectFailure(ConnectFailure {
                        cid,
                        message: format!(
                            "Could not determine whether session {} is still active: {:?}. \
                         Nothing was changed; try again.",
                            cid, e
                        ),
                        request_id: Some(request_id),
                        reason_code: None,
                        admission_challenge: None,
                    });
                    return Some(HandledRequestResult { response, uuid });
                }
            },
        };
        let tracked = sign_in::tracked(link, sdk_holds);

        // Prove the caller knows the password before handing them a tracked session. The
        // live branch never reaches the SDK, so nothing else in it ever looks at the
        // password: it used to re-point the session's message stream to the caller and
        // return the real CID on the strength of a username alone. A takeover does reach
        // the SDK, but it stops the reconnect first, so a wrong password must not get
        // that far either.
        //
        // See kernel/credential_fingerprint.rs for why this is a recorded fingerprint and
        // not a local credential check -- the short version is that authentication
        // belongs to the server, re-connecting here would reset the ratchet this branch
        // exists to protect, and the SDK's client-side `validate_credentials` rejects
        // every password.
        let authorized = match tracked {
            sign_in::Tracked::Stale => false,
            sign_in::Tracked::Live | sign_in::Tracked::Reconnecting => {
                let presented = match password_for_fingerprint.clone() {
                    Some(password) => {
                        crate::kernel::credential_fingerprint::derive(remote, &username, password)
                            .await
                    }
                    None => None,
                };
                let lock = this.server_connection_map.read();
                lock.get(&cid).is_some_and(|conn| {
                    crate::kernel::credential_fingerprint::matches(
                        conn.credential_fingerprint.as_ref(),
                        presented.as_ref(),
                    )
                })
            }
        };

        match sign_in::on_sign_in(tracked, authorized) {
            SignIn::Refuse => {
                citadel_sdk::logging::warn!(target: "citadel", "[Connect] REFUSED reuse of session {} for user {}: the password does not match the one that opened it", cid, username);
                cleanup_username(this, &username);
                // Deliberately the same message a wrong password on a fresh
                // account gets, and no CID: telling the caller that a session
                // exists for this username would make the handler an oracle for
                // who is signed in on this agent.
                let response = InternalServiceResponse::ConnectFailure(ConnectFailure {
                    cid: 0,
                    message: "Invalid username or password".to_string(),
                    request_id: Some(request_id),
                    reason_code: None,
                    admission_challenge: None,
                });
                return Some(HandledRequestResult { response, uuid });
            }
            SignIn::AlreadyActive => {
                citadel_sdk::logging::info!(target: "citadel", "[Connect] Session {} already active for user {} - returning SessionAlreadyActive", cid, username);
                crate::kernel::membership::take_over(this, cid, uuid);
                this.host_ilm_for(cid).await;
                // Lets the frontend handle it gracefully (e.g. redirect to the workspace).
                let response = InternalServiceResponse::SessionAlreadyActive(
                    citadel_internal_service_types::SessionAlreadyActive {
                        cid,
                        username: username.clone(),
                        message: "Session already active. Use the navbar to switch sessions or proceed to workspace.".to_string(),
                        request_id: Some(request_id),
                    },
                );
                cleanup_username(this, &username);
                return Some(HandledRequestResult { response, uuid });
            }
            SignIn::TakeOverReconnect => {
                citadel_sdk::logging::info!(target: "citadel", "[Connect] Session {} for user {} is reconnecting; the sign-in takes it over", cid, username);
                let credentials = crate::kernel::reconnect::Credentials {
                    reauth: pq_sign_in::kept(SessionScope::Full, false, password, None).reauth,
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
    // nothing else (kernel/pairing).
    let device = match (&password, &recovery_phrase, security_key) {
        (None, None, false) => match crate::kernel::pairing::enrolled_sign_in(this, &username) {
            Ok(device) => device,
            Err(message) => {
                cleanup_username(this, &username_for_cleanup);
                let response = InternalServiceResponse::ConnectFailure(ConnectFailure {
                    cid: 0,
                    message,
                    request_id: Some(request_id),
                    reason_code: None,
                    admission_challenge: None,
                });
                return Some(HandledRequestResult { response, uuid });
            }
        },
        _ => None,
    };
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
    match remote
        .connect(
            AuthenticationRequest::sign_in(username, factors),
            connect_mode,
            udp_mode,
            keep_alive_timeout,
            session_security_settings,
            server_password.clone(),
            this.server_certificate,
        )
        .await
    {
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
            let kept = underway.finish(password.clone(), granted.clone());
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
            let response = InternalServiceResponse::ConnectFailure(ConnectFailure {
                cid: 0,
                reason_code: pq_sign_in::failure_reason(err.code),
                admission_challenge: pq_sign_in::admission_challenge(&err),
                message: err.into_string(),
                request_id: Some(request_id),
            });

            cleanup_username(this, &username_for_cleanup);
            Some(HandledRequestResult { response, uuid })
        }
    }
}

fn no_revfs_key(username: &str, err: String, request_id: Uuid, uuid: Uuid) -> HandledRequestResult {
    citadel_sdk::logging::warn!(target: "citadel", "[Connect] REFUSED {}: no RE-VFS key: {}", username, err);
    let response = InternalServiceResponse::ConnectFailure(ConnectFailure {
        cid: 0,
        message: format!("The account's storage key is unavailable: {err}"),
        request_id: Some(request_id),
        reason_code: None,
        admission_challenge: None,
    });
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
