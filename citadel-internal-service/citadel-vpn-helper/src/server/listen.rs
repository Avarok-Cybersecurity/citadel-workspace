//! The socket, bound at the path the install named, in a directory only root can write (the
//! systemd unit's RuntimeDirectory, launchd's /var/run). Anyone may connect; the caller check
//! decides who is answered.
//!
//! Not socket-activated: the helper must run at boot anyway, to restore from its journal before
//! anything else (12.3), so it starts with the system and binds the socket itself.

use std::fs;
use std::io;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixListener;
use std::path::Path;

use crate::os::tool::trusted;

pub fn listener(path: &Path) -> io::Result<UnixListener> {
    let dir = path.parent().ok_or_else(|| {
        io::Error::new(io::ErrorKind::InvalidInput, "the socket needs a directory")
    })?;
    trusted(dir)?;
    match fs::symlink_metadata(path) {
        Ok(m) if m.file_type().is_symlink() || m.is_dir() => {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "something else is at the socket's path",
            ))
        }
        Ok(_) => fs::remove_file(path)?,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    let l = UnixListener::bind(path)?;
    fs::set_permissions(path, fs::Permissions::from_mode(0o666))?;
    Ok(l)
}
