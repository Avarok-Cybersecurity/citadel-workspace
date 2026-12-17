//! "Test connection": a real TURN Allocate on each of a server's URLs, from this device, timed.
//! The allocation is released as soon as it is made. Native only: a page has no TURN sockets.

use super::WorkspaceRelays;
use citadel_internal_service_types::{TurnTestAttempt, TurnTestTransport};
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::{TurnServerCredential, TurnTransport};
use citadel_wire::udp_traversal::turn_relay::TurnAllocation;
use std::sync::Arc;
use std::time::{Duration, Instant, UNIX_EPOCH};

/// The longest one URL's Allocate is waited on.
pub const ATTEMPT_TIMEOUT: Duration = Duration::from_secs(10);

fn transport(t: TurnTransport) -> TurnTestTransport {
    match t {
        TurnTransport::Udp => TurnTestTransport::Udp,
        TurnTransport::Tcp => TurnTestTransport::Tcp,
        TurnTransport::Tls => TurnTestTransport::Tls,
    }
}

/// The roots a `turns:` Allocate verifies the server against: the platform's, as for any site
/// an admin's TURN server is expected to have a certificate from.
async fn tls() -> Option<Arc<citadel_wire::exports::ClientConfig>> {
    match citadel_wire::tls::create_client_self_signed_config().await {
        Ok(config) => Some(Arc::new(config)),
        Err(err) => {
            warn!(target: "citadel", "[TURN test] no platform roots for turns: URLs: {err}");
            None
        }
    }
}

/// One attempt per URL of every server in `relays`, in order. The URLs are copied out first:
/// a borrowing closure held across the awaits is higher-ranked, and the request dispatcher's
/// recursive future then cannot prove `Send`.
pub async fn allocate_each(relays: &WorkspaceRelays) -> Vec<TurnTestAttempt> {
    let expires_at = UNIX_EPOCH + Duration::from_secs(relays.expires_at);
    let mut tls_config = None;
    let mut attempts = Vec::new();
    let urls: Vec<(String, Option<String>, Option<String>)> = relays
        .ice_servers
        .iter()
        .flat_map(|ice| {
            let (user, pass) = (ice.username.clone(), ice.credential.clone());
            ice.urls
                .iter()
                .map(move |url| (url.clone(), user.clone(), pass.clone()))
        })
        .collect();
    for (index, (url, username, credential)) in urls.into_iter().enumerate() {
        let url_index = u32::try_from(index).unwrap_or(u32::MAX);
        let server = match (username, credential) {
            (Some(user), Some(pass)) => {
                TurnServerCredential::new(&url, &user, &pass, Some(expires_at)).ok()
            }
            _ => None,
        };
        let Some(server) = server else {
            attempts.push(TurnTestAttempt {
                url_index,
                transport: None,
                allocated: false,
                elapsed_ms: 0,
            });
            continue;
        };
        if server.url.transport == TurnTransport::Tls && tls_config.is_none() {
            tls_config = tls().await;
        }
        let began = Instant::now();
        let outcome = citadel_io::time::timeout(
            ATTEMPT_TIMEOUT,
            TurnAllocation::allocate(&server, tls_config.clone()),
        )
        .await;
        let elapsed_ms = u32::try_from(began.elapsed().as_millis()).unwrap_or(u32::MAX);
        // Dropped here: the allocation is released.
        let allocated = matches!(outcome, Ok(Ok(_)));
        attempts.push(TurnTestAttempt {
            url_index,
            transport: Some(transport(server.url.transport)),
            allocated,
            elapsed_ms,
        });
    }
    attempts
}
