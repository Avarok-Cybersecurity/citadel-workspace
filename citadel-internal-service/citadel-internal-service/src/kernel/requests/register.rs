//! C2S Registration Handler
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
//! ### Register vs Connect
//! - `register.rs` (this file) → `remote.register()` → Creates NEW account with NEW CID
//! - `connect.rs` → `remote.connect()` → Connects to EXISTING account, SAME CID

use crate::kernel::account_proof::begins::Way;
use crate::kernel::account_server::Refusal;
use crate::kernel::identity::signed_up_here;
use crate::kernel::requests::{handle_request, HandledRequestResult};
use crate::kernel::session_route::deliver;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    FailureReason, InternalServiceRequest, InternalServiceResponse, RecoveryCodes,
};
use citadel_sdk::logging::info;
use citadel_sdk::prelude::{ConnectMode, ProtocolRemoteExt, Ratchet};
use uuid::Uuid;

/// A server that issued no recovery phrase registered an account nothing could recover, and
/// whose files would have no root (kernel/revfs_seed).
pub(crate) const NO_PHRASE: &str = "The server registered the account but issued no recovery \
     phrase. This agent registers only on servers that recover accounts with a phrase; update \
     the server, then register again under another username";

/// Who a registration is made for.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum SignUp {
    /// A window's or a start-up file's `Register`.
    Plain,
    /// `RegisterIdentity`, which pins the server's key itself.
    Identity,
}

pub(crate) async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
    sign_up: SignUp,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::Register {
        request_id,
        server_addr,
        full_name,
        username,
        proposed_password,
        connect_after_register,
        session_security_settings,
        server_password,
        admission_token,
        resume_lifetime_s,
    } = request
    else {
        unreachable!("Should never happen if programmed properly")
    };
    let remote = this.remote();

    // Resolve HERE, not in the browser.
    //
    // `server_addr` arrives as `host:port`, a hosted workspace host, or a
    // ws(s):// URL. It used to be a `SocketAddr`, which forced the page to
    // resolve a hostname itself -- with a DNS-over-HTTPS fetch to
    // `https://dns.google/resolve`. A hosted UI's Content-Security-Policy
    // refuses that connection, so on work.avarok.net every hostname address
    // timed out after 30 seconds while a raw IP worked, and where it did work it
    // disclosed each user's server to a third party.
    //
    // A failed lookup is answered, not logged: registration is a foreground
    // action and "Registration timed out" is what the user saw for a name that
    // simply does not resolve.
    let refuse_held = |message: String, held_for_server: Option<String>| {
        Some(HandledRequestResult {
            response: InternalServiceResponse::RegisterFailure(
                citadel_internal_service_types::RegisterFailure {
                    cid: 0,
                    message,
                    request_id: Some(request_id),
                    reason_code: held_for_server
                        .as_ref()
                        .map(|_| FailureReason::UsernameHeldForAnotherServer),
                    admission_challenge: None,
                    held_for_server,
                },
            ),
            uuid,
        })
    };
    let refuse = |message: String| refuse_held(message, None);

    let address = match crate::kernel::server_address::classify(&server_addr, &this.tenant_hosts) {
        Err(err) => return refuse(format!("invalid server address {server_addr}: {err}")),
        Ok(address) => address,
    };
    // Validated before anything is dialled: an address whose host cannot be
    // recorded is refused rather than registered under a host nothing reports.
    let server_host = match crate::kernel::server_host::from_typed(&address) {
        Err(err) => return refuse(format!("invalid server address {server_addr}: {err}")),
        Ok(server_host) => server_host,
    };
    // The canonical domain the account's recovery phrase is bound to. Never `None`: a server
    // that recovers accounts would register this one with no recovery credential at all.
    let recovery_domain = match crate::kernel::recovery_domain::of_server(&server_host) {
        Err(err) => return refuse(format!("Cannot register at {server_addr}: {err}")),
        Ok(domain) => domain.to_string(),
    };

    // One agent holds one account per username: the SDK stores an account by
    // `username_to_cid(username)` and saves a new registration over whatever is there.
    // Registering a name this agent holds for another server would erase that account
    // here, so it is refused before anything is dialled. The same server is the
    // server's to decide (a username it already has is refused there).
    let held = match crate::kernel::account_server::check(remote, &username, &server_addr, &this.tenant_hosts).await {
        Ok(()) => true,
        Err(Refusal::NoSuchAccount) => false,
        Err(Refusal::OnAnotherServer(held)) => {
            return refuse_held(
                format!("This device already has an account named {username} on {held}; one device holds one account per username"),
                Some(held),
            )
        }
        Err(Refusal::InvalidServer(err)) => {
            return refuse(format!("could not check this device's accounts for {username}: {err}"))
        }
    };

    let begins = match this.begins(&username, Way::Named).await {
        Ok(begins) => begins,
        Err(message) => return refuse(message),
    };

    #[cfg(target_arch = "wasm32")]
    let address = match crate::kernel::requests::in_page::as_dialled(address).await {
        Ok(address) => address,
        Err(err) => return refuse(err),
    };
    let registered = match address {
        crate::kernel::server_address::ServerAddress::WebSocket(endpoint) => {
            info!(target: "citadel", "About to register to {endpoint} for user {username}");
            remote
                .register_to_endpoint_admitted(
                    endpoint,
                    full_name,
                    username.clone(),
                    proposed_password.clone(),
                    session_security_settings,
                    server_password.clone(),
                    admission_token,
                    Some(recovery_domain.clone()),
                    this.server_certificate,
                )
                .await
        }
        crate::kernel::server_address::ServerAddress::HostPort(host_port) => {
            let server_addr = match crate::rt::lookup_host(&host_port).await {
                Ok(mut addrs) => match addrs.next() {
                    Some(addr) => addr,
                    None => return refuse(format!("{host_port} resolved to no addresses")),
                },
                Err(err) => return refuse(format!("could not resolve {host_port}: {err}")),
            };
            info!(target: "citadel", "About to connect to server {server_addr:?} for user {username}");
            remote
                .register_admitted(
                    server_addr,
                    full_name,
                    username.clone(),
                    proposed_password.clone(),
                    session_security_settings,
                    server_password.clone(),
                    admission_token,
                    Some(recovery_domain.clone()),
                    this.server_certificate,
                )
                .await
        }
    };

    if let Ok(res) = &registered {
        if !held {
            this.drop_leftover_standing(res.cid).await;
        }
        // Before the connect below, so the session it opens reports the host.
        //
        // Logged, not answered as a failure: the server has already created the
        // account, and a RegisterFailure would send the user to register again
        // into "username taken". The account works without the label.
        if let Err(err) = crate::kernel::server_host::store(remote, res.cid, &server_host).await {
            citadel_sdk::logging::warn!(
                target: "citadel",
                "[Register] Registered {} but could not record its server host {}: {}",
                res.cid, server_host, err
            );
        }
        if sign_up == SignUp::Plain {
            if let Err(err) = signed_up_here::store(remote.account_manager(), res.cid).await {
                citadel_sdk::logging::warn!(target: "citadel", "[Register] {} registered, but that it signed up here was not recorded: {err}", res.cid);
            }
        }
    }

    drop(begins);
    match registered {
        Ok(res) => {
            // The phrase exists only here: the SDK drew it on this client, and the server keeps
            // only its factor's public key. The words go to the window that registered, once,
            // and nowhere else -- not to a log, not to the store. Their seed is the account's
            // RE-VFS root, stored sealed before anything can use a key.
            let Some(words) = res.recovery_phrase.map(RecoveryCodes) else {
                citadel_sdk::logging::warn!(target: "citadel", "[Register] {} registered at {}, which issued no recovery phrase", res.cid, server_host);
                return Some(HandledRequestResult {
                    response: InternalServiceResponse::RegisterFailure(
                        citadel_internal_service_types::RegisterFailure {
                            cid: res.cid,
                            reason_code: None,
                            admission_challenge: None,
                            held_for_server: None,
                            message: NO_PHRASE.to_string(),
                            request_id: Some(request_id),
                        },
                    ),
                    uuid,
                });
            };
            store_root(this, res.cid, &words).await;
            let response = InternalServiceResponse::RegisterSuccess(
                citadel_internal_service_types::RegisterSuccess {
                    cid: res.cid,
                    request_id: Some(request_id),
                    recovery_phrase: words,
                    identity: None,
                },
            );
            if !connect_after_register {
                return Some(HandledRequestResult { response, uuid });
            }
            // Sent ahead of the connect's own answer, which keeps the request id.
            if deliver(&this.tx_to_localhost_clients, &[uuid], response).is_empty() {
                citadel_sdk::logging::warn!(target: "citadel", "[Register] {} registered, but its window left before the recovery phrase reached it", res.cid);
            }
            let connect_command = InternalServiceRequest::Connect {
                resume_lifetime_s,
                username,
                // The host just recorded for the account: the Connect signs in exactly it.
                server_address: server_host,
                password: Some(proposed_password),
                security_key: false,
                recovery_phrase: None,
                keep_alive_timeout: None,
                udp_mode: citadel_internal_service_types::SIGN_IN_UDP_MODE,
                // The Connect handler sets force_login by origin (requests/connect_mode.rs).
                connect_mode: ConnectMode::Standard { force_login: false },
                session_security_settings,
                request_id,
                server_password,
                admission_token: None,
            };

            handle_request(this, uuid, connect_command).await
        }
        Err(err) => {
            let response = InternalServiceResponse::RegisterFailure(
                citadel_internal_service_types::RegisterFailure {
                    cid: 0,
                    reason_code: crate::kernel::sign_in::failure_reason(err.code),
                    admission_challenge: crate::kernel::sign_in::admission_challenge(&err),
                    held_for_server: None,
                    message: err.into_string(),
                    request_id: Some(request_id),
                },
            );

            Some(HandledRequestResult { response, uuid })
        }
    }
}

/// The issued phrase's seed becomes the account's RE-VFS root. Logged, not answered as a
/// failure: the account exists at the server and the words must still reach the window. Without
/// a stored root the account's sign-ins here are refused (`revfs_seed::NO_ROOT`) until the phrase
/// recovers it on this device, which stores the root then.
async fn store_root<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    words: &RecoveryCodes,
) {
    use crate::kernel::revfs_seed::{self, Adopt};
    let stored = match revfs_seed::seed_of_words(&words.0) {
        Ok(seed) => {
            let (vault, remote) = (this.revfs_vault.get(), this.remote());
            revfs_seed::adopt_phrase(vault, remote, cid, &seed, Adopt::Replace).await
        }
        Err(err) => Err(err),
    };
    if let Err(err) = stored {
        citadel_sdk::logging::warn!(target: "citadel", "[Register] {cid} registered, but its RE-VFS root was not stored: {err}");
    }
}
