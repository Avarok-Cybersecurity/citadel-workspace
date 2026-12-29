//! [`serve_exit`]: an exit, start to end, for any host that holds connections (the agent, a
//! self-hosted workspace server). Its setup is plain [`citadel_vpn`] and [`citadel_tun`] values,
//! every one explicit; its clients are the connections' VPN ends; its firewall is the port the
//! host passes (on Linux, `citadel_tun::NftEgress`).

use super::exec::{exec, ClientStream, ExecPolicy};
use super::link::Budget;
use super::machine_networks::MachineNetworks;
use super::records::Recording;
use super::Ended;
use citadel_io::time::Duration;
use citadel_tun::{
    exit_serve, gateway_addresses, DeviceSource, EgressPort, Offload, OpenDevice, OsPackets,
    Performance, Setup,
};
use citadel_vpn::{ExitRules, PacketSink, PacketSource};
use std::io;

/// How often the machine is looked at: a forwarding switch the exit set and finds reset ends it,
/// and a network the machine joined is blocked too.
const MACHINE_CHECK: Duration = Duration::from_secs(5);

/// Everything an exit is started with. No field has a default.
pub struct ExitSetup {
    /// The gateway device the exit opens: 1 to 15 of `[a-z0-9]`.
    pub device: String,
    /// The interface its clients' traffic leaves by.
    pub uplink: String,
    pub rules: ExitRules,
    pub mtu: u16,
    pub profile: Performance,
    pub offload: Offload,
    pub policy: ExecPolicy,
    /// What the exit records, and where.
    pub recording: Recording,
    /// The networks this machine stands in, blocked with the private ones.
    pub own: Box<dyn MachineNetworks>,
}

/// Opens the device, installs the egress and serves `clients` until the egress ends, the
/// forwarding is reset under it, or the host drops the future. Everything it changed on the
/// machine is put back when it returns.
pub async fn serve_exit<C, S, K, P>(setup: ExitSetup, port: P, clients: C) -> io::Result<Ended>
where
    C: futures::Stream<Item = ClientStream<S, K>> + Unpin,
    S: PacketSource + 'static,
    K: PacketSink + Budget,
    P: EgressPort,
{
    let device = OsPackets {
        device: DeviceSource::Open(OpenDevice {
            name: setup.device.clone(),
            setup: Setup::Configure {
                addresses: gateway_addresses(&setup.rules)?,
            },
        }),
        mtu: setup.mtu,
        profile: setup.profile,
        offload: setup.offload,
    };
    let own = setup.own;
    let names = (setup.device.as_str(), setup.uplink.as_str());
    let (serve, _guard, mut watch) = exit_serve(device, &setup.rules, own.own()?, names, port)?;
    let served = exec(clients, serve, setup.policy, setup.recording);
    futures::pin_mut!(served);
    let mut every = citadel_io::time::interval(MACHINE_CHECK);
    loop {
        citadel_io::tokio::select! {
            ended = &mut served => return Ok(ended),
            _ = every.tick() => {
                if let Err(reset) = watch.check() {
                    return Ok(Ended::Io(io::Error::other(reset.to_string())));
                }
                match own.own() {
                    Ok(now) => {
                        if let Err(why) = watch.follow(now) {
                            return Ok(Ended::Io(io::Error::other(why.to_string())));
                        }
                    }
                    // Those it was last known to stand in stay blocked.
                    Err(why) => log::warn!(target: "citadel", "vpn exit: the machine's networks are unreadable: {why}"),
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vpn::exec_tests::offer;
    use crate::vpn::mem::{MemSink, Source};
    use citadel_io::tokio;
    use citadel_tun::{Family, Sysctl, V6Probe};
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
            device: "citun0\"; flush".into(),
            uplink: "lo".into(),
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
            offload: Offload::Off,
            policy: ExecPolicy {
                offer: offer(),
                block_internal: true,
                open: Default::default(),
            },
            own: Box::new(crate::vpn::ThisMachine),
            recording: crate::vpn::exec_records_tests::recording(0).0,
        };
        let clients = futures::stream::pending::<ClientStream<Source, MemSink>>();
        let refused = serve_exit(setup, Untouched, clients).await.unwrap_err();
        assert_eq!(refused.kind(), io::ErrorKind::InvalidInput, "{refused}");
    }
}
