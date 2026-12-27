//! The OS's word that an interface or address changed, from the `if-watch` crate.

use crate::kernel::supervisor::ports::{NetworkWatch, NetworkWatchSource};
use crate::kernel::supervisor::types::NetworkChange;
use citadel_sdk::logging::warn;
use futures::future::BoxFuture;
use futures::{FutureExt, StreamExt};
use if_watch::tokio::IfWatcher;
use if_watch::IfEvent;
use std::net::IpAddr;

struct IfWatch(IfWatcher);

/// Opens an OS interface watch each time it is asked.
pub(super) struct IfWatchSource;

impl NetworkWatchSource for IfWatchSource {
    fn open(&self) -> Result<Box<dyn NetworkWatch>, String> {
        IfWatcher::new()
            .map(|watcher| Box::new(IfWatch(watcher)) as Box<dyn NetworkWatch>)
            .map_err(|err| err.to_string())
    }
}

/// Loopback addresses come and go with local tooling and carry no path to anyone.
fn is_route(event: &IfEvent) -> bool {
    let (IfEvent::Up(net) | IfEvent::Down(net)) = event;
    !matches!(net.addr(), IpAddr::V4(a) if a.is_loopback())
        && !matches!(net.addr(), IpAddr::V6(a) if a.is_loopback())
}

/// An address that came may be a way to the server; one that went is not.
fn change_of(event: &IfEvent) -> NetworkChange {
    match event {
        IfEvent::Up(_) => NetworkChange::MaybeBack,
        IfEvent::Down(_) => NetworkChange::Lost,
    }
}

impl NetworkWatch for IfWatch {
    fn next_change(&mut self) -> BoxFuture<'_, Option<NetworkChange>> {
        async move {
            loop {
                match self.0.next().await? {
                    Ok(event) if is_route(&event) => {
                        // A switch of networks arrives as a burst; it is one change.
                        let mut change = change_of(&event);
                        while let Some(Some(Ok(more))) = self.0.next().now_or_never() {
                            if is_route(&more) {
                                change = change.and(change_of(&more));
                            }
                        }
                        return Some(change);
                    }
                    Ok(_) => {}
                    Err(err) => {
                        warn!(target: "citadel::supervisor", "the network watch failed: {err}");
                        return None;
                    }
                }
            }
        }
        .boxed()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use if_watch::IpNet;

    fn net(text: &str) -> IpNet {
        text.parse().expect("a test address")
    }

    #[test]
    fn loopback_is_not_a_route() {
        assert!(!is_route(&IfEvent::Up(net("127.0.0.1/8"))));
        assert!(!is_route(&IfEvent::Down(net("::1/128"))));
    }

    #[test]
    fn only_an_address_that_came_may_bring_the_server_back() {
        let lan = net("192.168.1.20/24");
        assert_eq!(change_of(&IfEvent::Up(lan)), NetworkChange::MaybeBack);
        assert_eq!(change_of(&IfEvent::Down(lan)), NetworkChange::Lost);
    }

    #[test]
    fn a_lan_address_is_a_route_either_way() {
        assert!(is_route(&IfEvent::Up(net("192.168.1.20/24"))));
        assert!(is_route(&IfEvent::Down(net("fd00::5/64"))));
    }
}
