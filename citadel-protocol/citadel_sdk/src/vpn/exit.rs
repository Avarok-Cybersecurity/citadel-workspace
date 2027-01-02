//! [`serve_exit`]: an exit, start to end, for any host that holds connections (the agent, a
//! self-hosted workspace server). Its setup is plain [`citadel_vpn`] and [`citadel_tun`] values,
//! every one explicit; its clients are the connections' VPN ends; its firewall is the port the
//! host passes (on Linux, `citadel_tun::NftEgress`). [`serve_held`] is the same exit on an egress
//! somebody else set up and holds.

use super::exec::{exec, ClientStream, ExecPolicy};
use super::exit_config::MachineEnds;
use super::link::Budget;
use super::machine_networks::MachineNetworks;
use super::records::Recording;
use super::Ended;
use citadel_io::time::Duration;
use citadel_tun::{
    exit_serve, gateway_addresses, DeviceSource, EgressPort, EgressWatch, OpenDevice, OsPackets,
    Performance, Setup,
};
use citadel_vpn::{ExitRules, OwnNetworks, PacketSink, PacketSource, Serve};
use futures::future::BoxFuture;
use std::io;

/// How often the machine is looked at: a forwarding switch the exit set and finds reset ends it,
/// and a network the machine joined is blocked too.
const MACHINE_CHECK: Duration = Duration::from_secs(5);

/// Everything an exit is started with. No field has a default.
pub struct ExitSetup {
    pub rules: ExitRules,
    pub mtu: u16,
    pub profile: Performance,
    pub policy: ExecPolicy,
    /// What the exit records, and where.
    pub recording: Recording,
    /// The networks this machine stands in, blocked with the private ones.
    pub own: Box<dyn MachineNetworks>,
}

/// What keeps an exit's egress true while it runs, whoever set it up.
pub trait ExitHold: Send {
    /// Looks whether it still is, and has it block `own`: the machine's networks, or `None` where
    /// they could not be read. An error ends the exit. Clients are served meanwhile.
    fn look(&mut self, own: Option<OwnNetworks>) -> BoxFuture<'_, io::Result<()>>;
}

impl<P: EgressPort> ExitHold for EgressWatch<P> {
    fn look(&mut self, own: Option<OwnNetworks>) -> BoxFuture<'_, io::Result<()>> {
        Box::pin(async move {
            let kept = self.check().and_then(|()| match own {
                Some(own) => self.follow(own),
                None => Ok(()),
            });
            kept.map_err(|why| io::Error::other(why.to_string()))
        })
    }
}

/// Opens the device, installs the egress and serves `clients` until the egress ends, the
/// forwarding is reset under it, or the host drops the future. Everything it changed on the
/// machine is put back when it returns.
pub async fn serve_exit<C, S, K, P>(
    setup: ExitSetup,
    ends: MachineEnds,
    port: P,
    clients: C,
) -> io::Result<Ended>
where
    C: futures::Stream<Item = ClientStream<S, K>> + Unpin,
    S: PacketSource + 'static,
    K: PacketSink + Budget,
    P: EgressPort,
{
    let device = OsPackets {
        device: DeviceSource::Open(OpenDevice {
            name: ends.device.clone(),
            setup: Setup::Configure {
                addresses: gateway_addresses(&setup.rules)?,
            },
        }),
        mtu: setup.mtu,
        profile: setup.profile,
        offload: ends.offload,
    };
    let names = (ends.device.as_str(), ends.uplink.as_str());
    let own = setup.own.own()?;
    let (serve, _guard, watch) = exit_serve(device, &setup.rules, own, names, port)?;
    Ok(serve_held(setup, serve, watch, clients).await)
}

/// Serves `clients` through `egress`, which is there already, until it ends or `hold` finds it
/// gone, or the host drops the future.
pub async fn serve_held<C, S, K, E, H>(
    setup: ExitSetup,
    egress: E,
    mut hold: H,
    clients: C,
) -> Ended
where
    C: futures::Stream<Item = ClientStream<S, K>> + Unpin,
    S: PacketSource + 'static,
    K: PacketSink + Budget,
    E: Serve,
    H: ExitHold,
{
    let own = setup.own;
    let served = exec(clients, egress, setup.policy, setup.recording);
    let gone = async {
        let mut every = citadel_io::time::interval(MACHINE_CHECK);
        loop {
            let _at = every.tick().await;
            let now = own.own().inspect_err(|why| {
                // Those it was last known to stand in stay blocked.
                log::warn!(target: "citadel", "vpn exit: the machine's networks are unreadable: {why}");
            });
            if let Err(why) = hold.look(now.ok()).await {
                return why;
            }
        }
    };
    citadel_io::tokio::select! {
        ended = served => ended,
        why = gone => Ended::Io(why),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vpn::exec_tests::offer;
    use crate::vpn::mem::{MemSink, Source};
    use citadel_io::tokio;
    use citadel_tun::{Family, Offload, Sysctl, V6Probe};
    use citadel_vpn::{IpNet, MasqueradePorts, UplinkRoute};

    /// A firewall that must never be reached.
    struct Untouched;

    impl EgressPort for Untouched {
        fn probe_v6(&mut self, _: &str) -> io::Result<V6Probe> {
            unreachable!("the firewall was asked")
        }
        fn read(&mut self, _: &Sysctl) -> io::Result<i64> {
            unreachable!("the firewall was asked")
        }
        fn write(&mut self, _: &Sysctl, _: i64) -> io::Result<()> {
            unreachable!("the firewall was asked")
        }
        fn check_table(&mut self, _: &str) -> io::Result<()> {
            unreachable!("the firewall was asked")
        }
        fn install_table(&mut self, _: &str) -> io::Result<()> {
            unreachable!("the firewall was asked")
        }
        fn refill_sets(&mut self, _: &str) -> io::Result<()> {
            unreachable!("the firewall was asked")
        }
        fn remove_table(&mut self) -> io::Result<()> {
            unreachable!("the firewall was asked")
        }
        fn has_table(&mut self) -> io::Result<bool> {
            unreachable!("the firewall was asked")
        }
        fn uplink_routes(&mut self, _: Family, _: &str) -> io::Result<Vec<UplinkRoute>> {
            unreachable!("the routes were asked")
        }
        fn put_routes(&mut self, _: Family, _: &str, _: &[UplinkRoute]) -> io::Result<()> {
            unreachable!("the routes were asked")
        }
        fn clear_routes(&mut self, _: Family) -> io::Result<()> {
            unreachable!("the routes were asked")
        }
        fn put_rule(&mut self, _: Family, _: &str) -> io::Result<()> {
            unreachable!("the routes were asked")
        }
        fn has_rule(&mut self, _: Family, _: &str) -> io::Result<bool> {
            unreachable!("the routes were asked")
        }
        fn remove_rule(&mut self, _: Family, _: &str) -> io::Result<()> {
            unreachable!("the routes were asked")
        }
    }

    #[tokio::test]
    async fn a_device_name_that_could_carry_a_rule_is_refused_before_the_machine_is_touched() {
        let setup = ExitSetup {
            rules: ExitRules {
                v4_pool: Some(IpNet::new("10.98.0.0".parse().unwrap(), 24).unwrap()),
                v6_prefix: None,
                resolvers: vec!["9.9.9.9".parse().unwrap()],
                block_private_destinations: true,
                block_outgoing_mail: true,
                blocked_ports: vec![],
                new_connections_per_second: 50,
                new_connections_per_second_total: 500,
                tracked_connections: 2000,
                tracked_connections_total: 8000,
                masquerade_ports: MasqueradePorts::Any,
            },
            mtu: citadel_tun::MIN_MTU,
            profile: Performance::Balanced,
            policy: ExecPolicy {
                offer: offer(),
                block_internal: true,
                open: Default::default(),
                records_by_default: Box::pin(futures::stream::pending()),
            },
            own: Box::new(crate::vpn::ThisMachine),
            recording: crate::vpn::exec_records_tests::recording(0).0,
        };
        let ends = MachineEnds {
            device: "citun0\"; flush".into(),
            uplink: "lo".into(),
            offload: Offload::Off,
            nft: "/usr/sbin/nft".into(),
        };
        let clients = futures::stream::pending::<ClientStream<Source, MemSink>>();
        let started = serve_exit(setup, ends, Untouched, clients).await;
        let refused = started.unwrap_err();
        assert_eq!(refused.kind(), io::ErrorKind::InvalidInput, "{refused}");
    }
}

#[cfg(test)]
#[path = "exit_held_tests.rs"]
mod held_tests;
