//! The device requests that ask the server: a sign-in window withdrawing itself
//! (`WithdrawOwnDevice`), and the primary's list hiding devices the server no longer holds.

use crate::kernel::p2p_kex::standing::Standing;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_types::{
    AccountDeviceWithdrawn, AccountDevicesInfo, InternalServiceResponse,
};
use citadel_sdk::prelude::{CitadelClientServerConnection, DeviceManagementExt, Ratchet};
use std::collections::HashSet;
use std::sync::Arc;
use uuid::Uuid;

pub(crate) const ONLY_A_WINDOW_WITHDRAWS: &str =
    "only a sign-in window withdraws itself; a device is revoked from the primary";

/// Whether this device may withdraw itself: a sign-in window only. The server refuses the
/// account's first device anyway; the primary and certified devices are revoked, never withdrawn.
pub(crate) fn may_withdraw(standing: Option<&Standing>) -> Result<(), String> {
    match standing {
        Some(Standing::SignInWindow(_)) => Ok(()),
        _ => Err(ONLY_A_WINDOW_WITHDRAWS.into()),
    }
}

fn handle_of<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> Result<Arc<CitadelClientServerConnection<R>>, String> {
    let map = this.server_connection_map.read();
    let session = map.get(&cid).ok_or("this session is gone")?;
    Ok(session.sign_in.handle.clone())
}

pub(super) async fn withdraw_own<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    standing: Option<&Standing>,
    request_id: Uuid,
) -> Result<InternalServiceResponse, String> {
    may_withdraw(standing)?;
    let device = handle_of(this, cid)?
        .withdraw_this_device()
        .await
        .map_err(|err| format!("the server kept this device: {}", err.into_string()))?;
    let device_id_hex = hex::encode(device);
    citadel_sdk::logging::info!(target: "citadel", "[Devices] {cid}: this sign-in window withdrew ({device_id_hex})");
    Ok(InternalServiceResponse::AccountDeviceWithdrawn(
        AccountDeviceWithdrawn {
            cid,
            device_id_hex,
            request_id: Some(request_id),
        },
    ))
}

/// Drops from `info` every device that is not revoked and that the server's roster no longer
/// holds (it withdrew). Kept in the standing, so the root can still revoke it. When the server
/// cannot be asked, the list is the standing's, and that is logged.
pub(super) async fn hide_withdrawn<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    info: &mut AccountDevicesInfo,
) {
    let roster = match handle_of(this, cid) {
        Ok(handle) => handle.list_devices().await.map_err(|err| err.into_string()),
        Err(err) => Err(err),
    };
    match roster {
        Ok(roster) => {
            let held: HashSet<String> = roster.iter().map(|d| hex::encode(d.device_id)).collect();
            retain_held(info, &held);
        }
        Err(why) => {
            citadel_sdk::logging::warn!(target: "citadel", "[Devices] {cid}: listing devices without the server's roster: {why}");
        }
    }
}

/// Pure: keeps revoked devices and those `held` names.
pub(crate) fn retain_held(info: &mut AccountDevicesInfo, held: &HashSet<String>) {
    info.devices
        .retain(|device| device.revoked || held.contains(&device.device_id_hex));
}

#[cfg(test)]
#[path = "account_devices_server_tests.rs"]
mod tests;
