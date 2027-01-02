//! The agent's one seam onto its host's runtime: what differs between the
//! installed agent (native tokio) and the in-page agent (wasm32-unknown-unknown
//! in a dedicated Worker, docs/IN-PAGE-AGENT.md).
//!
//! On native every item here is the exact tokio/std item the agent used before
//! this module existed, re-exported, so the native build is unchanged. On wasm32
//! the browser has no sockets of its own, no filesystem and no blocking pool;
//! those items fail fast with `Unsupported` instead of panicking deep inside a
//! request handler.

use std::net::SocketAddr;

/// Spawn onto the agent's runtime: a tokio task on native, a `spawn_local` task
/// on the LocalSet the SDK runs its kernel in on wasm32.
pub(crate) use citadel_io::spawn;

/// Wall-clock now as std's `SystemTime`, the type SDK APIs take on every target.
/// `SystemTime::now()` panics on wasm32-unknown-unknown; the browser's clock
/// stands in for it there.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn system_now() -> std::time::SystemTime {
    std::time::SystemTime::now()
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn system_now() -> std::time::SystemTime {
    let since_epoch = web_time::SystemTime::now()
        .duration_since(web_time::UNIX_EPOCH)
        .unwrap_or_default();
    std::time::UNIX_EPOCH + since_epoch
}

/// Run blocking work off the async workers: tokio's blocking pool on native. A worker has
/// no blocking pool, and the worker IS the thread kept off the page's UI, so on wasm32 the
/// work runs as a local task, to completion, when the executor reaches it.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) use tokio::task::spawn_blocking;

#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_blocking<F, R>(work: F) -> tokio::task::JoinHandle<R>
where
    F: FnOnce() -> R + 'static,
    R: 'static,
{
    citadel_io::spawn(async move { work() })
}

/// Spawn onto `set`: `JoinSet::spawn` needs a tokio runtime, which wasm32 has not; there
/// the set's tasks run on the SDK's LocalSet.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn spawn_into<F>(set: &mut tokio::task::JoinSet<()>, task: F) -> tokio::task::AbortHandle
where
    F: std::future::Future<Output = ()> + Send + 'static,
{
    set.spawn(task)
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_into<F>(set: &mut tokio::task::JoinSet<()>, task: F) -> tokio::task::AbortHandle
where
    F: std::future::Future<Output = ()> + 'static,
{
    set.spawn_local(task)
}

pub(crate) mod time {
    pub(crate) use citadel_io::time::*;
    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) use tokio::time::timeout_at;
    #[cfg(target_arch = "wasm32")]
    pub(crate) use wasmtimer::tokio::timeout_at;
}

/// The addresses `host_port` resolves to.
///
/// A browser cannot resolve names itself (no DNS API), so on wasm32 only an
/// address literal is accepted; a name is refused rather than guessed.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) async fn lookup_host(
    host_port: &str,
) -> std::io::Result<impl Iterator<Item = SocketAddr> + '_> {
    Ok(resolved(citadel_io::egress::lookup_host(host_port))
        .await?
        .into_iter())
}

/// A person waits on the server a name leads to, so a resolver that says nothing is a failure.
#[cfg(not(target_arch = "wasm32"))]
const RESOLVES_WITHIN: std::time::Duration = std::time::Duration::from_secs(10);

#[cfg(not(target_arch = "wasm32"))]
async fn resolved<A>(
    lookup: impl std::future::Future<Output = std::io::Result<A>>,
) -> std::io::Result<A> {
    let silent = |_| {
        let why = format!("no answer within {RESOLVES_WITHIN:?}");
        Err(std::io::Error::new(std::io::ErrorKind::TimedOut, why))
    };
    time::timeout(RESOLVES_WITHIN, lookup)
        .await
        .unwrap_or_else(silent)
}

#[cfg(target_arch = "wasm32")]
pub(crate) async fn lookup_host(
    host_port: &str,
) -> std::io::Result<impl Iterator<Item = SocketAddr> + '_> {
    address_literal(host_port).map(std::iter::once)
}

/// `host_port` as an address literal, refusing a name. Pure, so it is tested on
/// every target although only the in-page agent resolves this way.
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub(crate) fn address_literal(host_port: &str) -> std::io::Result<SocketAddr> {
    host_port.parse().map_err(|_| {
        std::io::Error::new(
            std::io::ErrorKind::Unsupported,
            format!("the in-page agent cannot resolve {host_port}: give an IP address or a WebSocket URL"),
        )
    })
}

#[cfg(test)]
#[path = "rt_tests.rs"]
mod tests;
