//! The unattended VPN start-up file: env (`INTERNAL_SERVICE_VPN_STARTUP`) over CLI
//! (`--vpn-startup`), read and checked before anything is bound, so a launch check refuses a file
//! the agent could not run. Its password file must be the owner's alone. However the account's
//! run or its deregistration (`--vpn-deregister`) ends, the process ends with it: 0 only for a
//! confirmed deregistration, 1 with the reason otherwise, so a failed sign-in or registration
//! stops the agent rather than leaving it up without its VPN.

use std::error::Error;
use std::path::{Path, PathBuf};

pub(crate) const VPN_STARTUP_ENV: &str = "INTERNAL_SERVICE_VPN_STARTUP";

/// The start-up file in force: env over CLI, an empty value unset.
pub(crate) fn path_of(env: Option<&str>, cli: Option<&Path>) -> Option<PathBuf> {
    env.filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or(cli.map(Path::to_path_buf))
}

#[cfg(feature = "vpn")]
pub(crate) type Unattended = citadel_internal_service::vpn_startup::UnattendedVpn;
#[cfg(not(feature = "vpn"))]
pub(crate) type Unattended = std::convert::Infallible;
#[cfg(feature = "vpn")]
use citadel_internal_service::vpn_startup::Then;
/// What `--vpn-deregister` asks of an agent built without VPN: nothing it could do.
#[cfg(not(feature = "vpn"))]
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Then {
    Run,
    Deregister,
}

/// The process's end once the account's run or deregistration has ended.
#[cfg(feature = "vpn")]
fn ends_the_process() -> citadel_internal_service::vpn_startup::Ended {
    std::sync::Arc::new(|ended: Result<(), String>| match ended {
        Ok(()) => std::process::exit(0),
        Err(why) => {
            eprintln!("Error: the VPN start-up account: {why}");
            std::process::exit(1)
        }
    })
}

/// The file at `path`, its password read, or why the agent cannot start with it.
#[cfg(feature = "vpn")]
pub(crate) fn read(path: &Path, then: Then) -> Result<Unattended, Box<dyn Error>> {
    use citadel_internal_service::vpn_startup::{
        parse, password, password_file_is_private, MachineExit, Role,
    };
    use citadel_sdk::prelude::SecBuffer;
    let text = std::fs::read_to_string(path)
        .map_err(|e| format!("the VPN start-up file {}: {e}", path.display()))?;
    let startup = parse(&text)?;
    if then == Then::Run && matches!(startup.role, Role::Exit(_)) && !cfg!(target_os = "linux") {
        return Err("an exit runs on Linux only: its egress is nftables".into());
    }
    let secret = &startup.account.password_file;
    owners_alone(secret, password_file_is_private)?;
    let contents = std::fs::read(secret)?;
    let password = SecBuffer::from(password(&contents)?);
    Ok(Unattended {
        startup,
        password,
        egress: std::sync::Arc::new(MachineExit),
        then,
        ended: ends_the_process(),
    })
}

#[cfg(all(feature = "vpn", unix))]
fn owners_alone(secret: &Path, private: fn(u32) -> bool) -> Result<(), Box<dyn Error>> {
    use std::os::unix::fs::PermissionsExt;
    let mode = std::fs::metadata(secret)
        .map_err(|e| format!("the password file {}: {e}", secret.display()))?
        .permissions()
        .mode();
    match private(mode) {
        true => Ok(()),
        false => Err(format!(
            "the password file {} may be read by others (mode {:o}): only its owner may",
            secret.display(),
            mode & 0o777
        )
        .into()),
    }
}

/// No unattended VPN node runs here yet: its password file's privacy cannot be checked.
#[cfg(all(feature = "vpn", not(unix)))]
fn owners_alone(secret: &Path, _: fn(u32) -> bool) -> Result<(), Box<dyn Error>> {
    Err(format!(
        "{}: an unattended VPN agent runs on Unix only",
        secret.display()
    )
    .into())
}

/// The start-up file the environment or the command line names, read for what the command line
/// asks of it; `None` when neither names one.
pub(crate) fn resolve(opts: &crate::Options) -> Result<Option<Unattended>, Box<dyn Error>> {
    let env = std::env::var(VPN_STARTUP_ENV).ok();
    let then = match opts.vpn_deregister {
        true => Then::Deregister,
        false => Then::Run,
    };
    match path_of(env.as_deref(), opts.vpn_startup.as_deref()) {
        Some(path) => read(&path, then).map(Some),
        None if then == Then::Deregister => {
            Err("--vpn-deregister needs the start-up file whose account it deregisters".into())
        }
        None => Ok(None),
    }
}

/// The service, told to run the file's account and role once it starts, and which servers' lists
/// of VPN servers it takes.
#[cfg(feature = "vpn")]
pub(crate) fn applied<T, R>(
    service: citadel_internal_service::kernel::CitadelWorkspaceService<T, R>,
    unattended: Option<Unattended>,
    any_certificate: bool,
) -> citadel_internal_service::kernel::CitadelWorkspaceService<T, R>
where
    T: citadel_internal_service_connector::io_interface::IOInterface + Sync,
    R: citadel_sdk::prelude::Ratchet,
{
    let service = crate::server_certificate::with_vpn_lists(service);
    // An agent that takes any certificate has nothing to tell an old address's new owner by.
    #[cfg(unix)]
    let service = match any_certificate {
        true => service,
        false => service.with_saved_server_addresses(),
    };
    #[cfg(not(unix))]
    let _ = any_certificate;
    match unattended {
        Some(unattended) => service.with_vpn_startup(unattended),
        None => service,
    }
}

#[cfg(not(feature = "vpn"))]
pub(crate) fn applied<S>(service: S, unattended: Option<Unattended>, _: bool) -> S {
    match unattended {
        Some(never) => match never {},
        None => service,
    }
}

/// An agent built without VPN refuses a start-up file rather than ignore it.
#[cfg(not(feature = "vpn"))]
pub(crate) fn read(path: &Path, _: Then) -> Result<Unattended, Box<dyn Error>> {
    Err(format!(
        "{} names a VPN start-up file, and this agent was built without VPN",
        path.display()
    )
    .into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_environment_names_the_file_over_the_command_line() {
        let cli = Path::new("/etc/cli.toml");
        assert_eq!(
            path_of(Some("/etc/env.toml"), Some(cli)),
            Some(PathBuf::from("/etc/env.toml"))
        );
        assert_eq!(path_of(Some(""), Some(cli)), Some(cli.to_path_buf()));
        assert_eq!(path_of(None, None), None);
    }

    #[cfg(all(feature = "vpn", unix))]
    #[test]
    fn a_password_file_others_can_read_is_refused_and_the_owners_is_read() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let secret = dir.path().join("password");
        std::fs::write(&secret, "proof pass\n").unwrap();
        let sample = include_str!("../../deploy/turn/test/vpn-proof-startup-client.toml");
        let at = "/run/credentials/citadel-vpn-proof.service/password";
        let file = dir.path().join("vpn-proof.toml");
        std::fs::write(&file, sample.replace(at, secret.to_str().unwrap())).unwrap();
        std::fs::set_permissions(&secret, std::fs::Permissions::from_mode(0o644)).unwrap();
        let refused = read(&file, Then::Run)
            .err()
            .expect("read by others")
            .to_string();
        assert!(refused.contains("may be read by others"), "{refused}");
        std::fs::set_permissions(&secret, std::fs::Permissions::from_mode(0o600)).unwrap();
        let unattended = read(&file, Then::Run).unwrap();
        assert_eq!(unattended.password.as_ref(), b"proof pass");
        assert_eq!(unattended.startup.account.username, "vpnproof-turn2");
    }
}
