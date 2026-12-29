//! The fake kernel of the egress tests: it holds values and records writes; it decides nothing,
//! except that a host-wide switch cannot be written, as the real port refuses it.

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
    pub force_forwarding: bool,
    pub fail_install: bool,
}

impl FakeKernel {
    pub(crate) fn new(log: Log) -> Self {
        Self {
            log,
            values: Default::default(),
            force_forwarding: false,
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
    }
}

impl EgressPort for FakeKernel {
    fn probe_v6(&mut self, _: &str) -> io::Result<V6Probe> {
        let all_forwarding = self.read(&Sysctl::AllForwardingV6)? == 1;
        Ok(V6Probe {
            force_forwarding: self.force_forwarding,
            all_forwarding,
        })
    }
    fn read(&mut self, s: &Sysctl) -> io::Result<i64> {
        Ok(*self.values.lock().unwrap().get(s).unwrap_or(&0))
    }
    fn write(&mut self, s: &Sysctl, value: i64) -> io::Result<()> {
        if !s.per_device() {
            return Err(io::Error::new(io::ErrorKind::PermissionDenied, "host-wide"));
        }
        self.note(format!("{}={value}", label(s)));
        self.values.lock().unwrap().insert(s.clone(), value);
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
    fn refill_sets(&mut self, refill: &str) -> io::Result<()> {
        self.note(refill.into());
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
        new_connections_per_second_total: 500,
        tracked_connections: 2000,
        tracked_connections_total: 8000,
        masquerade_ports: citadel_vpn::MasqueradePorts::Any,
    }
}
