//! A name that leads to whichever server the test points it at.

use parking_lot::Mutex;
use std::error::Error;
use std::net::SocketAddr;
use std::sync::Arc;

/// A TCP front on a fixed port forwarding to whichever server `target` names, so a server can
/// be "re-created" at the same address with a fresh database.
pub async fn spawn_front(
    target: SocketAddr,
) -> Result<(u16, Arc<Mutex<SocketAddr>>), Box<dyn Error>> {
    let first = tokio::net::lookup_host("localhost:0")
        .await?
        .next()
        .ok_or("localhost resolves to nothing")?;
    let listener = tokio::net::TcpListener::bind(first).await?;
    let port = listener.local_addr()?.port();
    let target = Arc::new(Mutex::new(target));
    let routed = target.clone();
    tokio::spawn(async move {
        while let Ok((mut inbound, _)) = listener.accept().await {
            let to = *routed.lock();
            tokio::spawn(async move {
                if let Ok(mut outbound) = tokio::net::TcpStream::connect(to).await {
                    let _ = tokio::io::copy_bidirectional(&mut inbound, &mut outbound).await;
                }
            });
        }
    });
    Ok((port, target))
}
