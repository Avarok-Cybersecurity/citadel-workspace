//! The fake kernel of the egress tests: it holds values and records writes; it decides nothing,
//! except the kernel's own rule that writing all.forwarding writes every device's v6 forwarding.

use crate::egress::*;
use crate::sysctl::{Sysctl, V6Probe};
use citadel_vpn::{ExitRules, IpNet};
use std::collections::HashMap;
use std::io;
use std::sync::{Arc, Mutex};

pub(crate) type Log = Arc<Mutex<Vec<String>>>;
pub(crate) type Values = Arc<Mutex<HashMap<Sysctl, i64>>>;

pub(crate) struct FakeKernel {
    pub log: Log,
    pub values: Values,
    pub v6: V6Probe,
    pub devices: Vec<String>,
    pub fail_install: bool,
}

impl FakeKernel {
    pub(crate) fn new(log: Log) -> Self {
        let v6 = V6Probe {
            available: true,
            force_forwarding: false,
        };
        let devices = ["citun0", "eth0", "lo"].map(String::from).to_vec();
        Self {
            log,
            values: Default::default(),
            v6,
            devices,
            fail_install: false,
        }
    }
    fn note(&self, s: String) {
        self.log.lock().unwrap().push(s);
    }
}

pub(crate) fn label(s: &Sysctl) -> String {
    match s {
        Sysctl::Forwarding { family, device } => format!("{device} {family:?} forwarding"),
        Sysctl::AllForwardingV6 => "all V6 forwarding".into(),
        Sysctl::ForceForwardingV6 { device } => format!("{device} force_forwarding"),
        Sysctl::AcceptRa { device } => format!("{device} accept_ra"),
    }
}

impl EgressPort for FakeKernel {
    fn probe_v6(&mut self, _: &str) -> io::Result<V6Probe> {
        Ok(self.v6)
    }
    fn devices(&mut self) -> io::Result<Vec<String>> {
        Ok(self.devices.clone())
    }
    fn read(&mut self, s: &Sysctl) -> io::Result<i64> {
        Ok(*self.values.lock().unwrap().get(s).unwrap_or(&0))
    }
    fn write(&mut self, s: &Sysctl, value: i64) -> io::Result<()> {
        self.note(format!("{}={value}", label(s)));
        let mut values = self.values.lock().unwrap();
        // The kernel's own rule: writing all.forwarding writes every device's v6 forwarding.
        if *s == Sysctl::AllForwardingV6 {
            for device in &self.devices {
                let own = Sysctl::Forwarding {
                    family: Family::V6,
                    device: device.clone(),
                };
                values.insert(own, value);
            }
        }
        values.insert(s.clone(), value);
        Ok(())
    }
    fn check_table(&mut self, _: &str) -> io::Result<()> {
        self.note("check".into());
        Ok(())
    }
    fn install_table(&mut self, _: &str) -> io::Result<()> {
        if self.fail_install {
            return Err(io::Error::other("nft refused"));
        }
        self.note("install".into());
        Ok(())
    }
    fn remove_table(&mut self) -> io::Result<()> {
        self.note("remove".into());
        Ok(())
    }
}

pub(crate) fn rules(v6: bool) -> ExitRules {
    ExitRules {
        v4_pool: Some(IpNet::new("10.77.0.0".parse().unwrap(), 16).unwrap()),
        v6_prefix: v6.then(|| IpNet::new("fd00:77::".parse().unwrap(), 64).unwrap()),
        resolvers: vec!["9.9.9.9".parse().unwrap()],
        block_private_destinations: true,
        block_outgoing_mail: true,
        blocked_ports: vec![],
        new_connections_per_second: 50,
        tracked_connections: 2000,
    }
}
