//! kernel.toml's `[vpn_exit]`: the self-hosted workspace server as a VPN exit
//! (docs/plans/vpn/07 §7.8). Off unless the section is there; when it is, every key is required
//! and checked by the SDK's one exit schema (`citadel_sdk::vpn::exit_config`), and a value that
//! cannot be used stops the server from starting. A server built without VPN, and a hosted
//! server, refuse the section rather than ignore it.

/// The checked exit, as the SDK describes it.
#[cfg(all(feature = "vpn", not(target_family = "wasm")))]
pub type ExitRole = citadel_sdk::vpn::exit_config::ExitRole;

/// Nothing to describe in a build that cannot be an exit.
#[cfg(not(all(feature = "vpn", not(target_family = "wasm"))))]
#[derive(Debug)]
pub enum ExitRole {}

/// The exit `section` describes, on a server that is `hosted` or not; `None` without one.
pub fn resolve(section: Option<&toml::Table>, hosted: bool) -> Result<Option<ExitRole>, String> {
    let Some(section) = section else {
        return Ok(None);
    };
    if hosted {
        return Err("[vpn_exit] is set, but a hosted server is never a VPN exit".into());
    }
    checked(section).map(Some)
}

/// Starts the exit `role` describes.
#[cfg(all(feature = "vpn", target_os = "linux"))]
pub fn start<R: citadel_sdk::prelude::Ratchet + Send + Sync + 'static>(
    kernel: &crate::kernel::async_kernel::AsyncWorkspaceServerKernel<R>,
    role: ExitRole,
) -> Result<(), String> {
    super::exit::start(kernel, role)
}

/// A VPN exit's egress is nftables: elsewhere the section is refused.
#[cfg(all(feature = "vpn", not(target_family = "wasm"), not(target_os = "linux")))]
pub fn start<R: citadel_sdk::prelude::Ratchet + Send + Sync + 'static>(
    _kernel: &crate::kernel::async_kernel::AsyncWorkspaceServerKernel<R>,
    _role: ExitRole,
) -> Result<(), String> {
    Err("[vpn_exit] is set, but a VPN exit runs on Linux only".into())
}

/// A build that cannot be an exit has no role to start.
#[cfg(not(all(feature = "vpn", not(target_family = "wasm"))))]
pub fn start<R: citadel_sdk::prelude::Ratchet + Send + Sync + 'static>(
    _kernel: &crate::kernel::async_kernel::AsyncWorkspaceServerKernel<R>,
    role: ExitRole,
) -> Result<(), String> {
    match role {}
}

#[cfg(all(feature = "vpn", not(target_family = "wasm")))]
fn checked(section: &toml::Table) -> Result<ExitRole, String> {
    use citadel_sdk::vpn::exit_config::ExitSection;
    let raw: ExitSection = section
        .clone()
        .try_into()
        .map_err(|e| format!("[vpn_exit] {e}"))?;
    raw.check()
        .map_err(|e| format!("[vpn_exit] `vpn_exit.{}`: {}", e.key, e.why))
}

#[cfg(not(all(feature = "vpn", not(target_family = "wasm"))))]
fn checked(_: &toml::Table) -> Result<ExitRole, String> {
    Err("[vpn_exit] is set, but this server was built without VPN".into())
}
