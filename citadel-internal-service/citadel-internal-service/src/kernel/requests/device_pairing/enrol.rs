//! The grant's step on the new device: enrol with the server, then keep what the grant handed it.

use crate::kernel::account_server::Refusal;
use crate::kernel::p2p_kex::standing::DeviceSignInSecret;
use crate::kernel::pairing::codec::AccountBlob;
use crate::kernel::pairing::join::Opened;
use crate::kernel::server_address::ServerAddress;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::{
    DeviceEnrolment, DeviceEnrolmentExt, PreSharedKey, Ratchet, SessionSecuritySettings,
};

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
) -> Result<(u64, String), String> {
    let account: &AccountBlob = &opened.account;
    let remote = this.remote();
    let address = crate::kernel::server_address::classify(&account.server_addr)?;
    let server_host = crate::kernel::server_host::from_typed(&address)?;
    match crate::kernel::account_server::check(remote, &account.username, &server_host).await {
        Err(Refusal::NoSuchAccount) => {}
        Ok(()) | Err(Refusal::OnAnotherServer(_)) => {
            return Err(format!(
                "this device already holds an account named {}",
                account.username
            ))
        }
        Err(Refusal::InvalidServer(err)) => return Err(err.to_string()),
    }
    let enrolment = DeviceEnrolment {
        username: account.username.clone(),
        grant: account.enrolment.clone(),
        device_id: opened.device_id,
        device_key: opened.device_key.clone(),
    };
    let certificate = this.server_certificate;
    let enrolled = match address {
        ServerAddress::WebSocket(endpoint) => {
            let (security, password) = (dial.security, dial.server_password);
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
            let (security, password) = (dial.security, dial.server_password);
            remote
                .enrol_device(addr, enrolment, security, password, certificate)
                .await
        }
    }
    .map_err(|err| format!("the server refused the enrolment: {}", err.into_string()))?;
    let cid = enrolled.cid;
    if let Some(root) = &opened.root {
        this.install_account_key(cid, root.clone()).await?;
    }
    crate::kernel::server_host::store(remote, cid, &server_host).await?;
    let vault = this.revfs_vault.get();
    crate::kernel::revfs_seed::import_roots(vault, remote, cid, &account.revfs_roots).await?;
    let sign_in = DeviceSignInSecret(enrolled.device.to_bytes().to_vec());
    this.device_standings()?
        .enrolled(cid, opened.standing.clone(), sign_in)
        .await?;
    let _public = this
        .mailbox_keys()?
        .public_key_or_create(cid, crate::kernel::mailbox_keys::os_keygen_randomness)
        .await?;
    citadel_sdk::logging::info!(target: "citadel", "[Devices] {cid}: this device joined {} (primary: {})", account.username, opened.primary());
    Ok((cid, server_host))
}
