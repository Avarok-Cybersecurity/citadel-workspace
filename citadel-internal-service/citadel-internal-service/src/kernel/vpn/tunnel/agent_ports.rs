//! The agent's own ports: the session's taps, the machine it runs on, and (on Unix) the helper's
//! socket with the device it hands over.

use citadel_sdk::prelude::VpnWant;
use citadel_sdk::vpn::citadel_vpn::{IfAddr, IpNet};
use citadel_sdk::vpn::{
    healing, HealingSink, HealingSource, VpnPacketSink, VpnPacketSource, Wants,
};
use std::net::IpAddr;

use super::ports::{CitadelEnds, NotTaken, Surroundings};
use crate::kernel::vpn::tap_udp::VpnTaps;

/// A session's taps: a server's connection's pair, then each pair a recovery restores.
pub(crate) struct TapEnds(pub(crate) VpnTaps);

impl CitadelEnds for TapEnds {
    type Source = HealingSource<VpnPacketSource, VpnPacketSink, ()>;
    type Sink = HealingSink<VpnPacketSink>;
    type Want = VpnWant;

    fn take(&mut self, server: u64) -> Result<(Self::Source, Self::Sink), NotTaken> {
        let ((source, sink), newer) = self.0.lock().follow(server).ok_or(NotTaken::NotYet)?;
        let newer = futures::stream::unfold(newer, |mut newer| async move {
            let (source, sink) = newer.recv().await?;
            Some(((source, sink, ()), newer))
        });
        Ok(healing(source, sink, newer))
    }

    fn want(sink: &Self::Sink) -> VpnWant {
        sink.want()
    }
}

/// A server's ends, taken only once the session may use it (vpn/usable.rs).
pub(crate) struct Vetted<E> {
    pub(crate) ends: E,
    pub(crate) vet: Box<dyn Fn(u64) -> Result<(), NotTaken> + Send>,
}

impl<E: CitadelEnds> CitadelEnds for Vetted<E> {
    type Source = E::Source;
    type Sink = E::Sink;
    type Want = E::Want;

    fn take(&mut self, server: u64) -> Result<(Self::Source, Self::Sink), NotTaken> {
        (self.vet)(server)?;
        self.ends.take(server)
    }

    fn want(sink: &Self::Sink) -> Self::Want {
        E::want(sink)
    }
}

/// A server's ends, and while there are none, the server asked for: `reach` tells the one dialer
/// (the account's supervisor) the tunnel wants that peer, so it is dialled once the session can.
pub(crate) struct Reaching<E> {
    pub(crate) ends: E,
    pub(crate) reach: Box<dyn Fn(u64) + Send>,
}

impl<E: CitadelEnds> CitadelEnds for Reaching<E> {
    type Source = E::Source;
    type Sink = E::Sink;
    type Want = E::Want;

    fn take(&mut self, server: u64) -> Result<(Self::Source, Self::Sink), NotTaken> {
        let taken = self.ends.take(server);
        if matches!(taken, Err(NotTaken::NotYet)) {
            (self.reach)(server);
        }
        taken
    }

    fn want(sink: &Self::Sink) -> Self::Want {
        E::want(sink)
    }
}

/// The machine the agent runs on.
pub(crate) struct Machine {
    /// The agent's own servers and relays, resolved when the tunnel started.
    pub(crate) carriers: Vec<IpAddr>,
}

/// The networks `addresses` are on: each non-loopback address's network. An address whose prefix
/// is longer than its family allows is said and left out: it is on no network to compare.
pub(crate) fn networks_of(addresses: &[(IpAddr, u8)]) -> Vec<IpNet> {
    addresses
        .iter()
        .filter(|(addr, _)| !addr.is_loopback())
        .filter_map(|&(addr, prefix)| match IfAddr::new(addr, prefix) {
            Ok(on) => Some(on.network()),
            Err(why) => {
                log::warn!(target: "citadel", "[VPN] the machine reports {addr}/{prefix}: {why}");
                None
            }
        })
        .collect()
}

impl Surroundings for Machine {
    fn local_networks(&self) -> Vec<IpNet> {
        let addresses = match if_addrs::get_if_addrs() {
            Ok(interfaces) => interfaces,
            Err(why) => {
                // Nothing to compare is no overlap found, never a refusal: say so.
                log::warn!(target: "citadel", "[VPN] the machine's addresses are unreadable: {why}");
                return Vec::new();
            }
        };
        let pairs: Vec<(IpAddr, u8)> = addresses
            .iter()
            .map(|interface| match &interface.addr {
                if_addrs::IfAddr::V4(v4) => (IpAddr::V4(v4.ip), v4.prefixlen),
                if_addrs::IfAddr::V6(v6) => (IpAddr::V6(v6.ip), v6.prefixlen),
            })
            .collect();
        networks_of(&pairs)
    }

    fn carriers(&self) -> Vec<IpAddr> {
        self.carriers.clone()
    }

    fn now_ms(&self) -> u64 {
        crate::rt::system_now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|since| since.as_millis() as u64)
            .unwrap_or(0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_address_gives_its_network_and_loopback_none() {
        let nets = networks_of(&[
            ("192.168.1.37".parse().unwrap(), 24),
            ("127.0.0.1".parse().unwrap(), 8),
            ("fd00::1234".parse().unwrap(), 64),
        ]);
        assert_eq!(
            nets,
            vec![
                IpNet::new("192.168.1.0".parse().unwrap(), 24).unwrap(),
                IpNet::new("fd00::".parse().unwrap(), 64).unwrap(),
            ]
        );
    }
}
