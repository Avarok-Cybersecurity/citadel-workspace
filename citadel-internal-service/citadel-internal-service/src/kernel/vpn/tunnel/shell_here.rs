//! The machine and the paths the shell's tests run on.

use super::*;
use crate::kernel::vpn::my_records::MyRecords;
use crate::kernel::vpn::protection::Protection;
use crate::kernel::vpn::store::Known;
use crate::kernel::vpn::tunnel::paths::{Paths, Route};
use citadel_internal_service_types::vpn::VpnCarrier;
use citadel_sdk::vpn::citadel_vpn::IpNet;
use std::net::IpAddr;
use std::sync::atomic::{AtomicU64, Ordering};

/// This machine: whether the shell said its protection was lost, what a person was told, and how
/// far its clock went on.
#[derive(Clone, Default)]
pub(super) struct Here(
    pub(super) Protection,
    pub(super) Told,
    pub(super) Arc<AtomicU64>,
    pub(super) FakePaths,
    pub(super) Saves,
    pub(super) Arc<watch::Sender<MyRecords>>,
);

/// The connection's path, which the test moves: direct from the start.
#[derive(Clone)]
pub(super) struct FakePaths(pub(super) Arc<watch::Sender<Option<Route>>>);

impl Default for FakePaths {
    fn default() -> Self {
        let direct = Route {
            carrier: VpnCarrier::Direct,
            rtt_ms: None,
        };
        Self(Arc::new(watch::Sender::new(Some(direct))))
    }
}

impl Paths for FakePaths {
    fn now(&self, _: u64) -> Option<Route> {
        self.0.borrow().clone()
    }
    fn moves(&self, _: u64) -> futures::future::BoxFuture<'static, ()> {
        let mut path = self.0.subscribe();
        Box::pin(async move {
            let _ = path.changed().await;
        })
    }
}

/// The ends that were saved, and whether saving fails.
#[derive(Clone, Default)]
pub(super) struct Saves(pub(super) Arc<Mutex<(Vec<Known>, bool)>>);

pub(super) type Told = Arc<Mutex<Vec<VpnStopReason>>>;

impl Surroundings for Here {
    fn protection(&self) -> &Protection {
        &self.0
    }
    fn exposed(&self, why: VpnStopReason) {
        self.1.lock().push(why);
    }
    fn save_end(&self, end: Known) -> futures::future::BoxFuture<'static, bool> {
        let mut saves = self.4 .0.lock();
        saves.0.push(end);
        Box::pin(std::future::ready(!saves.1))
    }
    fn local_networks(&self) -> Vec<IpNet> {
        vec![IpNet::new("192.168.1.0".parse().unwrap(), 24).unwrap()]
    }
    fn carriers(&self) -> Vec<IpAddr> {
        vec!["203.0.113.7".parse().unwrap()]
    }
    fn now_ms(&self) -> u64 {
        1_000 + self.2.load(Ordering::Relaxed)
    }
    fn records(&self) -> watch::Receiver<MyRecords> {
        self.5.subscribe()
    }
    fn paths(&self) -> &dyn Paths {
        &self.3
    }
}
