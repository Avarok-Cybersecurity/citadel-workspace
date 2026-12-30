//! Asking this agent's privileged helper from a request: what it says, to put everything back, and
//! that an end it told of is known. Its client blocks, so each runs off the event loop.

use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::Ratchet;

/// How long a status check waits for the helper to greet.
const HELPER_STATUS_DEADLINE: std::time::Duration = std::time::Duration::from_secs(2);
/// How long the status waits for somebody else's question to end.
const HELPER_QUESTION_LASTS: std::time::Duration = std::time::Duration::from_millis(300);
/// How long putting everything back may take: routes, DNS and the firewall in turn.
#[cfg(unix)]
const HELPER_STOP_DEADLINE: std::time::Duration = std::time::Duration::from_secs(10);

/// What the helper says now, asked off the event loop: its client blocks.
pub(super) async fn current_reading(
    ours: bool,
    socket: Option<std::path::PathBuf>,
) -> crate::kernel::vpn::support::Reading {
    use crate::kernel::vpn::support::{read, this_build, DeviceSource};
    use citadel_vpn_helper_client::HelperStatus;
    let device = this_build();
    if device == DeviceSource::None {
        return read(device, ours, || HelperStatus::Missing);
    }
    // While this agent's own tunnel holds the helper there is nobody to wait for.
    let turn = match ours {
        true => std::time::Duration::ZERO,
        false => HELPER_QUESTION_LASTS,
    };
    let status = asked(move || helper_status(socket, turn)).await;
    crate::kernel::vpn::support::Reading {
        unfit: crate::kernel::vpn::own_connections::unfit(),
        ..read(device, ours, || status)
    }
}

/// The status `ask` reads off the event loop.
async fn asked(
    ask: impl FnOnce() -> citadel_vpn_helper_client::HelperStatus + Send + 'static,
) -> citadel_vpn_helper_client::HelperStatus {
    crate::rt::spawn_blocking(ask).await.unwrap_or_else(|why| {
        log::warn!(target: "citadel", "[VPN] the helper's status check did not finish: {why}");
        citadel_vpn_helper_client::HelperStatus::Missing
    })
}

/// What this agent's helper says of itself now.
pub(crate) async fn helper_now<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) -> citadel_vpn_helper_client::HelperStatus {
    let socket = crate::kernel::vpn::start::helper_socket(this);
    asked(move || helper_status(socket, std::time::Duration::ZERO)).await
}

/// Asks this agent's helper to put everything back, from whatever version it is: whether it did.
#[cfg(unix)]
pub(crate) async fn helper_stops<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) -> bool {
    use citadel_vpn_helper_client::HelperClient;
    let Some(socket) = crate::kernel::vpn::start::helper_socket(this) else {
        return false;
    };
    let stop = move || HelperClient::stop_any_version(&socket, HELPER_STOP_DEADLINE);
    match crate::rt::spawn_blocking(stop).await {
        Ok(Ok(())) => {
            crate::kernel::vpn::start::own_connections(this).let_go();
            true
        }
        Ok(Err(why)) => {
            log::warn!(target: "citadel", "[VPN] the helper did not end the block: {why:?}");
            false
        }
        Err(why) => {
            log::warn!(target: "citadel", "[VPN] ending the block did not finish: {why}");
            false
        }
    }
}

/// Asks this agent's helper to keep, for the agent that starts next, that the person turned the
/// VPN off: whether it has that on disk.
#[cfg(unix)]
pub(crate) async fn keep_off<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) -> bool {
    let Some(socket) = crate::kernel::vpn::start::helper_socket(this) else {
        return false;
    };
    let keep = move || citadel_vpn_helper_client::keep_off(&socket, HELPER_STATUS_DEADLINE);
    match crate::rt::spawn_blocking(keep).await {
        Ok(Ok(on_disk)) => on_disk,
        Ok(Err(why)) => {
            log::warn!(target: "citadel", "[VPN] the helper does not keep the turn-off: {why:?}");
            false
        }
        Err(why) => {
            log::warn!(target: "citadel", "[VPN] asking the helper to keep the turn-off did not finish: {why}");
            false
        }
    }
}

/// No helper serves this platform yet (Windows is phase 2).
#[cfg(not(unix))]
pub(crate) async fn keep_off<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
) -> bool {
    false
}

/// Tells this agent's helper that the end of `tunnel` is known here: whether it heard.
#[cfg(unix)]
pub(crate) async fn end_heard<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    tunnel: u64,
) -> bool {
    let Some(socket) = crate::kernel::vpn::start::helper_socket(this) else {
        return false;
    };
    let heard =
        move || citadel_vpn_helper_client::end_heard(&socket, HELPER_STATUS_DEADLINE, tunnel);
    matches!(crate::rt::spawn_blocking(heard).await, Ok(Ok(())))
}

/// No helper serves this platform yet (Windows is phase 2).
#[cfg(not(unix))]
pub(crate) async fn end_heard<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    _tunnel: u64,
) -> bool {
    false
}

/// No helper serves this platform yet (Windows is phase 2).
#[cfg(not(unix))]
pub(crate) async fn helper_stops<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
) -> bool {
    false
}

#[cfg(unix)]
fn helper_status(
    socket: Option<std::path::PathBuf>,
    turn: std::time::Duration,
) -> citadel_vpn_helper_client::HelperStatus {
    match socket {
        Some(socket) => {
            let status =
                citadel_vpn_helper_client::status_in_turn(&socket, HELPER_STATUS_DEADLINE, turn);
            // With no helper to say so: this agent did not come from the package that brings one.
            #[cfg(target_os = "linux")]
            if status == citadel_vpn_helper_client::HelperStatus::Missing
                && matches!(citadel_vpn_helper_client::agent_group::given(), Ok(false))
            {
                return citadel_vpn_helper_client::HelperStatus::NotTheAgent;
            }
            status
        }
        None => citadel_vpn_helper_client::HelperStatus::Missing,
    }
}

/// No helper serves this platform yet (Windows is phase 2).
#[cfg(not(unix))]
fn helper_status(
    _: Option<std::path::PathBuf>,
    _: std::time::Duration,
) -> citadel_vpn_helper_client::HelperStatus {
    citadel_vpn_helper_client::HelperStatus::Missing
}
