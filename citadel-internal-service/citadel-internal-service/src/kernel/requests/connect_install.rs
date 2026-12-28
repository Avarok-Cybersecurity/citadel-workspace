//! Recording a session the SDK has just signed in: a user's Connect (connect.rs), or a session
//! the in-page agent kept across a reload and signed in again with its resume credential
//! (kernel/kept_sessions). One path, so a restored session is the same session a sign-in makes.

use crate::kernel::reconnect::Credentials;
use crate::kernel::revfs_seed;
use crate::kernel::session_route::SessionRoute;
use crate::kernel::sign_in::{self as pq_sign_in, SessionSignIn};
use crate::kernel::{create_client_server_remote, CitadelWorkspaceService, Connection};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{ConnectFailure, InternalServiceResponse};
use citadel_sdk::prelude::{
    CitadelClientServerConnection, ProtocolRemoteExt, Ratchet, ResumeCredential, RevfsKey,
    SecBuffer, SessionScope,
};
use uuid::Uuid;

/// What the sign-in proved and left, beside the SDK's connection.
pub(crate) struct Install {
    /// The window the session is opened for: its first subscriber.
    pub uuid: Uuid,
    pub scope: SessionScope,
    /// The tokens the session starts with: none for a sign-in, and a kept session's own
    /// (kernel/kept_sessions/restore.rs), so that it is held from the moment it is recorded.
    pub attach_tokens: crate::kernel::attach_tokens::AttachTokens,
    /// A recovery session's phrase, hashed (sign_in::SessionSignIn).
    pub opened_by: Option<Vec<u8>>,
    pub credentials: Credentials,
    /// The password, when it alone proved the sign-in (sign_in::Kept).
    pub proved_alone: Option<SecBuffer>,
    /// The resume credential the session holds, if any: watched for expiry and reported.
    pub held: Option<ResumeCredential>,
    pub resume_max_lifetime_s: Option<u32>,
    pub revfs_key: RevfsKey,
    /// A recovery phrase's RE-VFS seed, for a device that held no root for the account.
    pub unrooted: Option<zeroize::Zeroizing<[u8; 32]>>,
}

/// What the Connect is answered with: a `ConnectSuccess` once recorded, else a `ConnectFailure`.
pub(crate) enum Installed {
    Recorded(InternalServiceResponse),
    Refused(InternalServiceResponse),
}

fn failure(cid: u64, request_id: Uuid, message: String) -> InternalServiceResponse {
    InternalServiceResponse::ConnectFailure(ConnectFailure {
        cid,
        message,
        request_id: Some(request_id),
        reason_code: None,
        admission_challenge: None,
    })
}

/// Records the session `conn_success` opened.
pub(crate) async fn install<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    conn_success: CitadelClientServerConnection<R>,
    install: Install,
) -> Installed {
    let Install {
        uuid,
        scope,
        attach_tokens,
        opened_by,
        credentials,
        proved_alone,
        held,
        resume_max_lifetime_s,
        revfs_key,
        unrooted,
    } = install;
    let remote = this.remote();
    let request_id = credentials.connect_request_id;
    let cid = conn_success.cid;
    let resumes_under = conn_success.server_id;
    let (sink, stream, handle) = match pq_sign_in::open(conn_success) {
        Ok(opened) => opened,
        Err(err) => {
            return Installed::Refused(failure(cid, request_id, err.into_string()));
        }
    };
    let client_server_remote = create_client_server_remote(
        stream.vconn_type,
        remote.clone(),
        credentials.session_security_settings,
    );

    // Refused rather than recorded under a placeholder: the session is recorded under this name,
    // and a placeholder matches no later Connect's guard, which then runs a second SDK connect
    // against a live session (the ratchet reset the guard prevents).
    let username = match remote.account_manager().get_username_by_cid(cid).await {
        Ok(Some(username)) => username,
        Ok(None) | Err(_) => {
            citadel_sdk::logging::warn!(
                target: "citadel",
                "[Connect] Could not read the username for {}; reporting the connect as \
                 failed rather than recording the session under a placeholder no later \
                 request will match",
                cid
            );
            return Installed::Refused(failure(
                cid,
                request_id,
                format!(
                    "Connected, but could not determine the username for session {}. \
                     Nothing is recorded under a name that would not match; try again.",
                    cid
                ),
            ));
        }
    };

    // Refused rather than reported empty: the UI keys every stored session on
    // `username@serverAddress`, so an empty one matches nothing and the live session reads as
    // dead. An account registered to a WebSocket URL is reported under the URL: its CNAC
    // address is the HTTP edge's, shared by every workspace behind it.
    let server_address = match remote.server_endpoint(cid).await {
        Ok(Some(endpoint)) => Ok(Some(endpoint.to_string())),
        Ok(None) => remote
            .account_manager()
            .get_persistence_handler()
            .get_cnac_by_cid(cid)
            .await
            .map(|cnac| cnac.map(|cnac| cnac.get_connect_info().addr.to_string()))
            .map_err(|err| err.into_string()),
        Err(err) => Err(err.into_string()),
    };
    let server_address = match server_address {
        Ok(Some(server_address)) => server_address,
        Ok(None) | Err(_) => {
            citadel_sdk::logging::warn!(
                target: "citadel",
                "[Connect] Could not read the server address for {}; reporting the \
                 connect as failed rather than under an address nothing matches",
                cid
            );
            return Installed::Refused(failure(
                cid,
                request_id,
                format!(
                    "Connected, but could not determine the server address for session \
                     {}. Nothing is recorded under a name that would not match; try again.",
                    cid
                ),
            ));
        }
    };

    // best-effort: the host is informational (a label for the account),
    // and a session must not be refused over a label. An unreadable one
    // is reported as absent and logged.
    let server_host = match crate::kernel::server_host::load(remote, cid).await {
        Ok(server_host) => server_host,
        Err(err) => {
            citadel_sdk::logging::warn!(
                target: "citadel",
                "[Connect] Could not read the recorded server host for {}: {}; reporting none",
                cid, err
            );
            None
        }
    };

    // Recorded from the password the SERVER just accepted, so a later
    // reuse request has something to prove itself against -- and only when the
    // password is all the sign-in proved. A session a key or the recovery phrase opened
    // records none, so neither a reuse nor an attach can reach it on a password.
    let fingerprint = match proved_alone {
        Some(password) => {
            crate::kernel::credential_fingerprint::derive(remote, &username, password).await
        }
        None => None,
    };

    let p2p_kex_signer = crate::kernel::p2p_kex::account_key(remote, cid).await;
    let subscribers = crate::kernel::session_subscribers::SessionSubscribers::new(uuid);
    let mut connection_struct = Connection::new(
        sink,
        client_server_remote,
        subscribers.clone(),
        username,
        server_address,
        server_host,
        fingerprint,
        credentials,
        SessionSignIn {
            handle,
            scope,
            opened_by,
        },
        revfs_key,
    );
    connection_struct.p2p_kex_signer = p2p_kex_signer;
    connection_struct.attach_tokens = attach_tokens;
    connection_struct.resumes_under = resumes_under;
    {
        let mut map = this.server_connection_map.write();
        map.insert(cid, connection_struct);
        // Signed in again: no longer signed out by the server. Under the map's
        // lock, as the give-up records it (reconnect/report.rs).
        this.signed_out.clear(cid);
    }
    this.set_by.signed_in(cid).await;
    crate::kernel::volunteer::apply::on_sign_in(this, cid);
    let response =
        InternalServiceResponse::ConnectSuccess(citadel_internal_service_types::ConnectSuccess {
            cid,
            request_id: Some(request_id),
            identity: None,
            resume_valid_until_utc: held.as_ref().map(|c| c.valid_until_utc()),
            resume_max_lifetime_s,
        });
    if let Some(credential) = held {
        crate::kernel::resume::watch::spawn(this, cid, credential);
    }

    crate::kernel::c2s_reader::spawn(
        SessionRoute::new(subscribers, this.tx_to_localhost_clients.clone()),
        cid,
        stream,
        request_id,
        this.c2s_readers(),
    );

    if let Some(seed) = unrooted {
        let adopted = revfs_seed::adopt_phrase(
            this.revfs_vault.get(),
            remote,
            cid,
            &seed,
            // The server took the phrase, and no root here opened: one that comes to open again
            // is kept beside it (revfs_seed/putting.rs `put_first`).
            revfs_seed::Adopt::Replace,
        )
        .await;
        if let Err(err) = adopted {
            citadel_sdk::logging::warn!(target: "citadel", "[Connect] {cid}'s phrase signed in, but its RE-VFS root was not stored: {err}");
        }
    }
    // A recovery session may not message or store: the server drops both, so no ILM is
    // hosted, and a re-key after a phrase regeneration waits for a full session.
    if scope == SessionScope::Full {
        this.host_ilm_for(cid).await;
        revfs_seed::resume(this, cid);
    }
    // Off the Connect's path: the answer to the window must not wait on the server.
    let telemetry = this.clone();
    drop(crate::telemetry::span::spawn_in_current_span(async move {
        telemetry.telemetry_session_started(cid).await;
    }));

    // Stable first: the session is up over its WebSocket; only now is WebTransport measured,
    // and, when upgrading, moved onto.
    if let Some(standby) = this.web_transport.clone() {
        let link = std::sync::Arc::new(crate::kernel::server_link::ServerLinks::new(
            this.server_connection_map.clone(),
        ));
        let carrier = crate::kernel::web_transport::carrier::KernelCarrier { this: this.clone() };
        drop(crate::rt::spawn(standby.run(
            cid,
            link,
            std::sync::Arc::new(carrier),
        )));
    }

    this.keep_citadel_relays(cid);
    this.keep_session(cid);
    Installed::Recorded(response)
}
