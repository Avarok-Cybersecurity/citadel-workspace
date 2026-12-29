//! Whether this kernel lets the agent keep its own sockets outside the tunnel: binding one to a
//! link without privilege came with Linux 5.7. Asked of the kernel itself, since a distribution
//! may bring a change to an older version or forbid it on a newer one.

/// A kernel's version, as far as anyone names it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Version {
    pub major: u16,
    pub minor: u16,
}

/// From `/proc/sys/kernel/osrelease`: `4.18.0-553.el8_10.x86_64`.
pub fn version(osrelease: &str) -> Option<Version> {
    let mut parts = osrelease.trim().split(|c: char| !c.is_ascii_digit());
    let mut next = || parts.next()?.parse().ok();
    Some(Version {
        major: next()?,
        minor: next()?,
    })
}

/// The running kernel's version if it does not let a socket of this process be bound to a link.
#[cfg(target_os = "linux")]
pub fn cannot_bind() -> std::io::Result<Option<Version>> {
    use nix::errno::Errno;
    use nix::sys::socket::{setsockopt, sockopt::BindToDevice};
    let socket = std::net::UdpSocket::bind((std::net::Ipv4Addr::LOCALHOST, 0))?;
    match setsockopt(&socket, BindToDevice, &"lo".into()) {
        Ok(()) => Ok(None),
        Err(Errno::EPERM) => {
            let release = std::fs::read_to_string("/proc/sys/kernel/osrelease")?;
            version(&release).map(Some).ok_or_else(|| {
                std::io::Error::other(format!("no version in the kernel's own name {release:?}"))
            })
        }
        Err(why) => Err(why.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_version_is_read_whatever_a_distribution_adds() {
        let read = |s| version(s).map(|v| (v.major, v.minor));
        assert_eq!(read("4.18.0-553.el8_10.x86_64\n"), Some((4, 18)));
        assert_eq!(read("5.4.0-216-generic"), Some((5, 4)));
        assert_eq!(read("6.12-rc3"), Some((6, 12)));
        for nothing in ["", "linux", "6"] {
            assert_eq!(read(nothing), None, "{nothing}");
        }
    }
}
