//! The agent's own way to a server's VPN datagrams: the session's taps, vetted and reached.

use citadel_sdk::prelude::{Ratchet, VpnWant};
use citadel_sdk::vpn::{
    healing, no_loop, HealingSink, HealingSource, NoLoopSink, NoLoopSource, VpnPacketSink,
    VpnPacketSource, Wants,
};
use std::net::IpAddr;
use std::sync::Arc;
use tokio::sync::mpsc::UnboundedReceiver;

use super::ports::{CitadelEnds, NotTaken};
use crate::kernel::vpn::other_end::OtherEnd;
use crate::kernel::vpn::tap_udp::{LentSource, VpnPair, VpnTaps};

/// A session's taps: a server's connection's pair, then each pair a recovery restores.
pub(crate) struct TapEnds(pub(crate) VpnTaps);

impl CitadelEnds for TapEnds {
    type Source = Followed;
    type Sink = HealingSink<VpnPacketSink>;
    type Want = VpnWant;

    fn take(&mut self, server: u64) -> Result<(Self::Source, Self::Sink), NotTaken> {
        let (pair, newer) = self
            .0
            .lock()
            .follow(OtherEnd::of(server))
            .ok_or(NotTaken::NotYet)?;
        let (source, sink) = pair;
        Ok(following((source.lend()?, sink), newer))
    }

    fn want(sink: &Self::Sink) -> VpnWant {
        sink.want()
    }
}

/// The taps of whichever session account `cid` has at each take, as a client's tunnel takes
/// them: again after it ended, while the connection is up.
pub(crate) struct SessionTaps<R: Ratchet> {
    sessions: Sessions<R>,
    cid: u64,
}

pub(crate) type Sessions<R> =
    Arc<parking_lot::RwLock<std::collections::HashMap<u64, crate::kernel::Connection<R>>>>;

impl<R: Ratchet> SessionTaps<R> {
    pub(crate) fn new(sessions: Sessions<R>, cid: u64) -> Self {
        Self { sessions, cid }
    }

    fn taps(&self) -> Option<VpnTaps> {
        let sessions = self.sessions.read();
        sessions.get(&self.cid).map(|conn| conn.vpn_taps.clone())
    }
}

/// A server's ends, its own asks to go through this account refused (07 §7.12).
impl<R: Ratchet> CitadelEnds for SessionTaps<R> {
    type Source = NoLoopSource<Followed, HealingSink<VpnPacketSink>>;
    type Sink = NoLoopSink<HealingSink<VpnPacketSink>>;
    type Want = VpnWant;

    fn take(&mut self, server: u64) -> Result<(Self::Source, Self::Sink), NotTaken> {
        let taps = self.taps().ok_or(NotTaken::NotYet)?;
        let ends = TunnelTaps(taps).take(server)?;
        Ok(no_loop((self.cid, server), ends))
    }

    fn want(sink: &Self::Sink) -> VpnWant {
        sink.want()
    }
}

/// One session's taps, taken again after a tunnel on them ended.
pub(crate) struct TunnelTaps(pub(crate) VpnTaps);

impl CitadelEnds for TunnelTaps {
    type Source = Followed;
    type Sink = HealingSink<VpnPacketSink>;
    type Want = VpnWant;

    fn take(&mut self, server: u64) -> Result<(Self::Source, Self::Sink), NotTaken> {
        let ((source, sink), newer) = self
            .0
            .lock()
            .again(OtherEnd::of(server))
            .ok_or(NotTaken::NotYet)?;
        Ok(following((source.lend_emptied()?, sink), newer))
    }

    fn want(sink: &Self::Sink) -> VpnWant {
        sink.want()
    }
}

/// A pair that moves on to each newer one.
type Followed = HealingSource<LentSource<VpnPacketSource>, VpnPacketSink, ()>;

fn following(
    (source, sink): (LentSource<VpnPacketSource>, VpnPacketSink),
    newer: UnboundedReceiver<VpnPair>,
) -> (Followed, HealingSink<VpnPacketSink>) {
    let newer = futures::stream::unfold(newer, |mut newer| async move {
        let (source, sink) = newer.recv().await?;
        // Just arrived, so no other tunnel holds it.
        Some(((source.lend().ok()?, sink, ()), newer))
    });
    healing(source, sink, newer)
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
    /// Whether the connection to it found no way but the workspace's server.
    pub(crate) no_path: Box<dyn Fn(u64) -> bool + Send>,
}

impl<E: CitadelEnds> CitadelEnds for Reaching<E> {
    type Source = E::Source;
    type Sink = E::Sink;
    type Want = E::Want;

    fn take(&mut self, server: u64) -> Result<(Self::Source, Self::Sink), NotTaken> {
        let taken = self.ends.take(server);
        if matches!(taken, Err(NotTaken::NotYet)) {
            (self.reach)(server);
            if (self.no_path)(server) {
                return Err(NotTaken::NoPath);
            }
        }
        taken
    }

    fn want(sink: &Self::Sink) -> Self::Want {
        E::want(sink)
    }
}

/// `ends` toward a server the tunnel may use. It is reached before it is vetted: a server the
/// workspace lists is vetted by what it says once it is connected.
pub(crate) fn toward<E>(
    ends: E,
    vet: Box<dyn Fn(u64) -> Result<(), NotTaken> + Send>,
    reach: Box<dyn Fn(u64) + Send>,
    no_path: Box<dyn Fn(u64) -> bool + Send>,
) -> Reaching<Vetted<E>> {
    Reaching {
        ends: Vetted { ends, vet },
        reach,
        no_path,
    }
}

/// The carriers among the addresses the agent's server resolved to: a server on this machine is
/// reached over loopback, which never leaves it and is no carrier the helper takes.
pub(crate) fn carriers_of(found: impl IntoIterator<Item = IpAddr>) -> Vec<IpAddr> {
    found
        .into_iter()
        .filter(citadel_vpn_helper_client::wire::is_carrier)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_server_on_this_machine_is_no_carrier_and_one_elsewhere_is() {
        let found = ["127.0.0.1", "::1", "203.0.113.7", "2001:db8::7"].map(|a| a.parse().unwrap());
        let kept: Vec<IpAddr> = ["203.0.113.7", "2001:db8::7"]
            .map(|a| a.parse().unwrap())
            .into();
        assert_eq!(carriers_of(found), kept);
    }

    /// Control: vet around the reaching and a listed server nobody connected to is never asked for.
    #[test]
    fn a_listed_server_that_said_nothing_yet_is_reached() {
        let (reached, asked) = std::sync::mpsc::channel();
        let taps = TunnelTaps(VpnTaps::default());
        let vet = Box::new(|_| Err(NotTaken::NotYet));
        let reach = Box::new(move |server| reached.send(server).expect("the test listens"));
        let mut ends = toward(taps, vet, reach, Box::new(|_| false));
        assert_eq!(ends.take(9).err(), Some(NotTaken::NotYet));
        assert_eq!(asked.try_recv(), Ok(9));
    }

    #[test]
    fn one_reached_through_the_workspaces_server_alone_is_said_to_have_no_path_and_still_reached() {
        let (reached, asked) = std::sync::mpsc::channel();
        let reach = Box::new(move |server| reached.send(server).expect("the test listens"));
        let taps = TunnelTaps(VpnTaps::default());
        let mut ends = toward(
            taps,
            Box::new(|_| Ok(())),
            reach,
            Box::new(|peer| peer == 9),
        );
        assert_eq!(ends.take(9).err(), Some(NotTaken::NoPath));
        assert_eq!(asked.try_recv(), Ok(9));
    }
}
