//! The caller check (06 §6.1, 11 §11.3), made before a byte is read: on Linux as
//! peer_linux.rs reads it, on macOS its code signature read from the connection's audit token. A caller that
//! fails is told at most why, and closed.

use std::io;
#[cfg(not(target_os = "linux"))]
use std::os::unix::net::UnixStream;
use std::path::Path;

use citadel_vpn_helper_client::wire::Refusal;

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
    // Whoever can write its directory can replace it.
    let dir = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    trusted(dir)?;
    let text = std::fs::read_to_string(path)?;
    callers::parse(&text).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

/// What was found of one caller, for the log and for the answer.
pub struct Ruling {
    /// The user it runs as.
    pub person: u32,
    /// Escaped: a program chooses its own name.
    pub who: String,
    /// Why it is refused, for the log, and what it is told, if anything.
    pub refused: Option<(String, Option<Refusal>)>,
}

#[cfg(target_os = "linux")]
pub use crate::server::peer_linux::ruling;

/// The agent's code-signing requirement, set by the packaging build
/// (`CITADEL_VPN_CALLER_REQUIREMENT`). Absent, and with no callers file, every caller is refused.
pub const BUILT_REQUIREMENT: Option<&str> = option_env!("CITADEL_VPN_CALLER_REQUIREMENT");

#[cfg(target_os = "macos")]
pub fn ruling(sock: &UnixStream, callers: &Callers) -> io::Result<Ruling> {
    use nix::sys::socket::{getsockopt, sockopt::LocalPeerPid};
    let pid = getsockopt(sock, LocalPeerPid).map_err(io::Error::from)?;
    let refused =
        (!signed(sock, callers)?).then(|| ("it is not signed as the agent".to_owned(), None));
    Ok(Ruling {
        person: nix::unistd::getpeereid(sock)
            .map_err(io::Error::from)?
            .0
            .as_raw(),
        who: format!("process {pid}"),
        refused,
    })
}

#[cfg(target_os = "macos")]
fn signed(sock: &UnixStream, callers: &Callers) -> io::Result<bool> {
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
pub fn ruling(sock: &UnixStream, _callers: &Callers) -> io::Result<Ruling> {
    Ok(Ruling {
        person: nix::unistd::getpeereid(sock)
            .map_err(io::Error::from)?
            .0
            .as_raw(),
        who: "a caller".into(),
        refused: Some(("this system has no caller check".into(), None)),
    })
}
