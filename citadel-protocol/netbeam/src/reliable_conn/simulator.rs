//! Network condition simulation module.
//!
//! This module provides tools for simulating various network conditions
//! such as latency and packet loss, which is useful for testing network
//! applications under different scenarios.

use crate::reliable_conn::{
    ConnAddr, ReliableOrderedConnectionToTarget, ReliableOrderedStreamToTarget,
};
use async_trait::async_trait;
use bytes::Bytes;
use citadel_io::tokio::sync::mpsc::UnboundedSender;
use rand::Rng;
use std::net::SocketAddr;
use std::sync::Arc;

/// Simulates network conditions for testing.
///
/// This struct wraps a reliable connection and adds simulated network
/// conditions such as latency, making it useful for testing how
/// applications behave under various network scenarios.
pub struct NetworkConnSimulator<T> {
    inner: Arc<T>,
    fwd: UnboundedSender<Vec<u8>>,
}

impl<T: ReliableOrderedConnectionToTarget + 'static> NetworkConnSimulator<T> {
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    pub(crate) fn new(min_lag: usize, inner: T) -> Self {
        let inner = Arc::new(inner);
        let inner_fwd = inner.clone();
        let (fwd, mut rx) = citadel_io::tokio::sync::mpsc::unbounded_channel::<Vec<u8>>();

        citadel_io::spawn(async move {
            while let Some(packet) = rx.recv().await {
                if min_lag != 0 {
                    let rnd = {
                        let mut rng = rand::thread_rng();
                        let max = 2 * min_lag;
                        rng.gen_range(min_lag..max) // 50 -> 150ms ping
                    };

                    citadel_io::time::sleep(std::time::Duration::from_millis(rnd as u64)).await;
                }

                inner_fwd.send_to_peer(&packet).await.unwrap();
            }
        });

        Self { inner, fwd }
    }
}

#[async_trait]
impl<T: ReliableOrderedStreamToTarget + 'static> ReliableOrderedStreamToTarget
    for NetworkConnSimulator<T>
{
    async fn send_to_peer(&self, input: &[u8]) -> std::io::Result<()> {
        let heap = input.to_vec();
        self.fwd
            .send(heap)
            .map_err(|err| std::io::Error::new(std::io::ErrorKind::BrokenPipe, err.to_string()))
    }

    async fn recv(&self) -> std::io::Result<Bytes> {
        self.inner.recv().await
    }
}

impl<T: ReliableOrderedConnectionToTarget + 'static> ConnAddr for NetworkConnSimulator<T> {
    fn local_addr(&self) -> std::io::Result<SocketAddr> {
        self.inner.local_addr()
    }

    fn peer_addr(&self) -> std::io::Result<SocketAddr> {
        self.inner.peer_addr()
    }
}
