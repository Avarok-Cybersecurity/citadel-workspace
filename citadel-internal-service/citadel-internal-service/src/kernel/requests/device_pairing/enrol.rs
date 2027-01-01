//! The grant's step on the new device: enrol with the server, then keep what the grant handed it.
//! A leftover copy of the same account is replaced (leftover.rs), and what it kept is carried over.

use super::leftover::{self, NameHeld};
use crate::kernel::account_proof::begins::Way;
use crate::kernel::account_proof::ledger::Earned;
use crate::kernel::p2p_kex::standing::{DeviceSignInSecret, Standing};
use crate::kernel::pairing::codec::AccountBlob;
use crate::kernel::pairing::join::Opened;
use crate::kernel::pairing::set_aside;
use crate::kernel::server_address::ServerAddress;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::{
    DeviceEnrolment, DeviceEnrolmentExt, EnrolSuccess, PreSharedKey, Ratchet,
    SessionSecuritySettings,
};
use uuid::Uuid;

#[derive(Clone)]
pub(super) struct Dial {
    pub(super) security: SessionSecuritySettings,
    pub(super) server_password: Option<PreSharedKey>,
}

/// Enrols this device with the grant, then keeps what the grant handed it: the server host, the
/// RE-VFS roots, and the standing and device sign-in, saved together.
pub(super) async fn enrol<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    opened: &Opened,
    dial: Dial,
    asker: Uuid,
) -> Result<(u64, String, Earned), String> {
    let account: &AccountBlob = &opened.account;
    let remote = this.remote();
    let address =
        crate::kernel::server_address::classify(&account.server_addr, &this.tenant_hosts)?;
    let server_host = crate::kernel::server_host::from_typed(&address)?;
    let accounts = remote.account_manager().get_persistence_handler();
    let cid = accounts.get_cid_by_username(&account.username);
    let begins = this.begins(&account.username, Way::Paired(asker)).await?;
    let _name = NameHeld::take(&this.connecting_usernames, &account.username)?;
    leftover::check(this, cid, &account.username, &server_host).await?;
    crate::kernel::account_server::about_to_dial(&account.username, &server_host);
    let window = matches!(opened.standing, Standing::SignInWindow(_));
    if window {
        leftover::check_for_a_window(this, cid).await?;
    }
    let enrolment = DeviceEnrolment {
        username: account.username.clone(),
        grant: account.enrolment.clone(),
        device_id: opened.device_id,
        device_key: opened.device_key.clone(),
    };
    set_aside::set_aside(accounts, cid).await?;
    let enrolled = present(this, address, enrolment, dial).await;
    // Refused or not: what was set aside belongs to whichever record is there now.
    let put_back = set_aside::put_back(accounts, cid).await;
    let enrolled = enrolled?;
    put_back?;
    if let Some(root) = &opened.root {
        this.install_account_key(cid, root.clone()).await?;
    }
    crate::kernel::server_host::store(remote, cid, &server_host).await?;
    // A sign-in window opens none of the account's files and no messenger (it was handed
    // neither): its RE-VFS root is its own, sealing nothing of the account's.
    let vault = this.revfs_vault.get();
    match window {
        true => crate::kernel::revfs_seed::own_throwaway_root(vault, remote, cid).await?,
        false => {
            crate::kernel::revfs_seed::import_roots(vault, remote, cid, &account.revfs_roots)
                .await?
        }
    }
    let sign_in = DeviceSignInSecret(enrolled.device.to_bytes().to_vec());
    this.device_standings()?
        .enrolled(cid, opened.standing.clone(), sign_in)
        .await?;
    if !window {
        let _public = this
            .mailbox_keys()?
            .public_key_or_create(cid, crate::kernel::mailbox_keys::os_keygen_randomness)
            .await?;
    }
    citadel_sdk::logging::info!(target: "citadel", "[Devices] {cid}: this device joined {} (primary: {})", account.username, opened.primary());
    let shows = begins.map_or(Earned::Secret, |begins| begins.shows());
    Ok((cid, server_host, shows))
}

/// The enrolment, dialled.
async fn present<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    address: ServerAddress,
    enrolment: DeviceEnrolment,
    dial: Dial,
) -> Result<EnrolSuccess, String> {
    let (remote, certificate) = (this.remote(), this.server_certificate);
    let (security, password) = (dial.security, dial.server_password);
    match address {
        ServerAddress::WebSocket(endpoint) => {
            remote
                .enrol_device_at_endpoint(endpoint, enrolment, security, password, certificate)
                .await
        }
        ServerAddress::HostPort(host_port) => {
            let addr = crate::rt::lookup_host(&host_port)
                .await
                .map_err(|err| format!("could not resolve {host_port}: {err}"))?
                .next()
                .ok_or_else(|| format!("{host_port} resolved to no addresses"))?;
            remote
                .enrol_device(addr, enrolment, security, password, certificate)
                .await
        }
    }
    .map_err(|err| format!("the server refused the enrolment: {}", err.into_string()))
}
