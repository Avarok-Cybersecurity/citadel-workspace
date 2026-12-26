//! The group the Linux package runs the agent set-group-id to. The VPN helper and its firewall
//! know the agent by it, so nothing the agent starts may have it.

use std::io;

/// The process's first act, before it has a second thread or starts anything. With VPN the group
/// is kept aside for the agent's own connections; without it, it is given up for good.
#[cfg(feature = "vpn")]
pub fn give_back() -> io::Result<()> {
    citadel_internal_service::vpn_agent_group::put_down()
}

#[cfg(not(feature = "vpn"))]
pub fn give_back() -> io::Result<()> {
    use nix::unistd::{getresgid, setresgid};
    let person = getresgid()?.real;
    setresgid(person, person, person)?;
    let now = getresgid()?;
    if now.effective != person || now.saved != person {
        return Err(io::Error::other(
            "the package's group could not be given up",
        ));
    }
    Ok(())
}
