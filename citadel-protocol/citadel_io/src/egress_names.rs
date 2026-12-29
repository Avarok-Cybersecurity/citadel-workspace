//! The names of what the program connects to: what each meant outside its tunnel is kept, for
//! when nobody else can say it.

use std::future::Future;
use std::io;
use std::net::SocketAddr;
use std::time::Duration;

use super::{door, Door, Side};
use crate::egress_use::current;

/// How long the system may take over a name when what it said earlier will do. Its question goes
/// into the tunnel, which answers nobody while it is down. Short: a dial's four seconds
/// (`TRANSPORT_CONNECT_TIMEOUT`) hold this wait and the connection after it.
const SYSTEM_LOOKUP: Duration = Duration::from_secs(1);
/// The names of a person's own servers, relays and peers' relays: tens.
const NAMES_KEPT: usize = 256;
/// What `host` resolved to in an earlier run, for when nobody answers for it in this one: behind
/// a block, or with the resolver down. It says only where to connect. Whoever saves an address
/// has a server that proves its name there.
pub fn remember(host: &str, port: u16, found: Vec<SocketAddr>) {
    door().remember(&name_of(host, port), found);
}

/// What `host` last resolved to in this run with nothing in the way: what is worth saving.
pub fn outside(host: &str, port: u16) -> Option<Vec<SocketAddr>> {
    door().outside(&name_of(host, port))
}

fn name_of(host: &str, port: u16) -> String {
    format!("{host}:{port}")
}

/// The addresses of `name`, a `host:port`.
pub async fn lookup_host(name: &str) -> io::Result<Vec<SocketAddr>> {
    door()
        .look_up(name.to_owned(), crate::tokio::net::lookup_host(name))
        .await
}

/// The addresses of `host`, with `port`.
pub async fn lookup_host_port(host: &str, port: u16) -> io::Result<Vec<SocketAddr>> {
    door()
        .look_up(
            name_of(host, port),
            crate::tokio::net::lookup_host((host, port)),
        )
        .await
}

impl Door {
    pub(super) fn remember(&self, name: &str, found: Vec<SocketAddr>) {
        let _earlier = self.saved.lock().insert(name.to_owned(), found);
    }

    pub(super) fn outside(&self, name: &str) -> Option<Vec<SocketAddr>> {
        self.known.lock().get(name).cloned()
    }

    /// In the tunnel a name may mean an address only the tunnel reaches. So for a connection past
    /// it, what the name meant outside comes first and the tunnel's answer after it; for one that
    /// goes through it, the tunnel's answer is the one, and what is kept serves when none comes.
    pub(super) async fn look_up(
        &self,
        name: String,
        system: impl Future<Output = io::Result<impl Iterator<Item = SocketAddr>>>,
    ) -> io::Result<Vec<SocketAddr>> {
        let saved = || self.saved.lock().get(&name).cloned();
        if !self.restricted() {
            let found: Vec<_> = match system.await {
                Ok(found) => found.collect(),
                Err(why) => return saved().ok_or(why),
            };
            // A tunnel that came up meanwhile may have given this answer.
            let mut known = self.known.lock();
            let room = known.len() < NAMES_KEPT || known.contains_key(&name);
            if !found.is_empty() && room && !self.restricted() {
                known.insert(name, found.clone());
            }
            return Ok(found);
        }
        let kept = self.outside(&name).or_else(saved);
        if self.side_of(current()) == Side::Through {
            return match system.await {
                Ok(found) => Ok(found.collect()),
                Err(why) => kept.ok_or(why),
            };
        }
        let Some(mut found) = kept else {
            return Ok(system.await?.collect());
        };
        if let Ok(Ok(now)) = crate::time::timeout(SYSTEM_LOOKUP, system).await {
            for address in now {
                if !found.contains(&address) {
                    found.push(address);
                }
            }
        }
        Ok(found)
    }
}
