//! The caller check (06 §6.1, 11 §11.3), made before a byte is read: on Linux the peer's user and
//! executable, on macOS its code signature read from the connection's audit token. A caller that
//! fails is closed without an answer.

use std::io;
use std::os::unix::net::UnixStream;
use std::path::Path;

use crate::core::callers::{self, Callers};
use crate::os::tool::trusted;

/// The callers file, read fresh for each connection, so an authorisation applies at once.
/// On macOS the file may be absent: the build names the agent's signature in the binary
/// ([`BUILT_REQUIREMENT`]), which the code signature of this binary protects.
pub fn load(path: &Path) -> io::Result<Callers> {
    let meta = match std::fs::symlink_metadata(path) {
        Err(e) if cfg!(target_os = "macos") && e.kind() == io::ErrorKind::NotFound => {
            return Ok(Callers::default())
        }
        other => other?,
    };
    if !meta.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "the callers file is not a file",
        ));
    }
    trusted(path)?;
    let text = std::fs::read_to_string(path)?;
    callers::parse(&text).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

#[cfg(target_os = "linux")]
pub fn admitted(sock: &UnixStream, callers: &Callers) -> io::Result<bool> {
    use nix::sys::socket::{getsockopt, sockopt::PeerCredentials};
    let cred = getsockopt(sock, PeerCredentials).map_err(io::Error::from)?;
    let exe = std::fs::read_link(format!("/proc/{}/exe", cred.pid()))?;
    let digest = || std::fs::read(&exe).ok().map(|b| callers::digest(&b));
    Ok(callers::admits_linux(callers, cred.uid(), &exe, digest))
}

/// The agent's code-signing requirement, set by the packaging build
/// (`CITADEL_VPN_CALLER_REQUIREMENT`). Absent, and with no callers file, every caller is refused.
pub const BUILT_REQUIREMENT: Option<&str> = option_env!("CITADEL_VPN_CALLER_REQUIREMENT");

#[cfg(target_os = "macos")]
pub fn admitted(sock: &UnixStream, callers: &Callers) -> io::Result<bool> {
    use core_foundation::base::TCFType;
    use core_foundation::data::CFData;
    use nix::sys::socket::{getsockopt, sockopt::LocalPeerToken};
    use security_framework::os::macos::code_signing::{
        Flags, GuestAttributes, SecCode, SecRequirement,
    };
    use std::str::FromStr;

    let Some(requirement) = callers.requirement.as_deref().or(BUILT_REQUIREMENT) else {
        return Ok(false);
    };
    let token = getsockopt(sock, LocalPeerToken).map_err(io::Error::from)?;
    let bytes: Vec<u8> = token.val.iter().flat_map(|v| v.to_ne_bytes()).collect();
    let data = CFData::from_buffer(&bytes);
    let mut attrs = GuestAttributes::new();
    attrs.set_audit_token(data.as_concrete_TypeRef());
    let refused =
        |e: security_framework::base::Error| io::Error::other(format!("code signing: {e}"));
    let Ok(code) = SecCode::copy_guest_with_attribues(None, &attrs, Flags::NONE) else {
        return Ok(false);
    };
    let requirement = SecRequirement::from_str(requirement).map_err(refused)?;
    Ok(code.check_validity(Flags::NONE, &requirement).is_ok())
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
pub fn admitted(_sock: &UnixStream, _callers: &Callers) -> io::Result<bool> {
    Ok(false)
}
