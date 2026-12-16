//! # Reliable Connection Module
//!
//! This module provides traits and implementations for reliable, ordered network connections.
//! It is designed to support both direct client-server connections and peer-to-peer connections
//! through NAT traversal.
//!
//! ## Key Components
//!
//! - `ReliableOrderedStreamToTarget`: Core trait for reliable message delivery
//! - `ConnAddr`: Trait for connection addressing
//! - `ReliableOrderedConnectionToTarget`: Combined trait for reliable addressed connections
//! - `StreamWrapper`: Implementation for AsyncRead + AsyncWrite streams (a raw byte stream keeps
//!   neither promise: writes can be partial and reads split and merge messages)
//! - `NetworkConnSimulator`: Network condition simulator for testing
//!
//! ## Features
//!
//! - Guaranteed message ordering
//! - Support for NAT traversal
//! - Optional encryption layer
//! - Automatic serialization/deserialization
//! - Network simulation for testing
//!
//! ## Example
//!
//! ```rust,no_run
//! use netbeam::reliable_conn::{ReliableOrderedStreamToTarget, StreamWrapper};
//! use anyhow::Result;
//! use citadel_io::tokio::net::TcpStream;
//!
//! async fn example() -> Result<()> {
//!     // This is just an example - replace with your actual connection
//!     let stream = TcpStream::connect("127.0.0.1:8080").await?;
//!     let reliable_stream = StreamWrapper::from(stream);
//!     
//!     // Send data with guaranteed ordering
//!     reliable_stream.send_to_peer(b"Hello").await?;
//!
//!     // Receive response
//!     let response = reliable_stream.recv().await?;
//!     println!("Received: {:?}", response);
//!     Ok(())
//! }
//! ```

use async_trait::async_trait;
use bytes::Bytes;
use serde::de::DeserializeOwned;
use serde::Serialize;
use std::net::SocketAddr;
use std::sync::Arc;

mod frame;
mod stream_wrapper;
#[cfg(all(test, not(target_family = "wasm")))]
mod stream_wrapper_tests;

pub use frame::MAX_FRAME_LEN;
pub use stream_wrapper::StreamWrapper;

#[async_trait]
/// Core trait for reliable, ordered message delivery between network endpoints.
///
/// This trait represents a connection that guarantees message ordering and delivery,
/// typically implemented over TCP or similar reliable protocols. It can be used for
/// both direct connections and NAT-traversed peer-to-peer connections.
pub trait ReliableOrderedStreamToTarget: Send + Sync {
    /// Sends plaintext data to the peer.
    ///
    /// This method accepts raw bytes and handles reliable delivery to the target. `Ok` means the
    /// whole of `input` was accepted, as one message.
    /// Implementations may optionally apply encryption or other transformations.
    ///
    /// # Arguments
    ///
    /// * `input` - The data to send
    async fn send_to_peer(&self, input: &[u8]) -> std::io::Result<()>;

    /// Receives plaintext data from the peer.
    ///
    /// Returns the next message in the ordered sequence from the peer: exactly the bytes of one
    /// `send_to_peer` call, never part of one and never two merged.
    /// Any encryption or transformation is handled by the implementation.
    async fn recv(&self) -> std::io::Result<Bytes>;
}

/// Trait for accessing connection addresses.
///
/// This trait provides methods to get both local and peer socket addresses,
/// which is essential for NAT traversal and connection management.
pub trait ConnAddr {
    /// Returns the local bind address.
    ///
    /// This is typically used for establishing local UDP sockets and
    /// identifying the local endpoint.
    fn local_addr(&self) -> std::io::Result<SocketAddr>;

    /// Returns the peer's address.
    ///
    /// For direct connections, this is the peer's socket address.
    /// For relayed connections, this should be the ultimate peer address,
    /// not the relay server address.
    fn peer_addr(&self) -> std::io::Result<SocketAddr>;
}

/// Combined trait for reliable, ordered, addressed connections.
///
/// This trait combines `ConnAddr` and `ReliableOrderedStreamToTarget` to provide
/// a complete interface for reliable network connections with addressing capabilities.
pub trait ReliableOrderedConnectionToTarget: ConnAddr + ReliableOrderedStreamToTarget {}
impl<T: ConnAddr + ReliableOrderedStreamToTarget> ReliableOrderedConnectionToTarget for T {}

#[async_trait]
pub trait ReliableOrderedStreamToTargetExt: ReliableOrderedStreamToTarget {
    async fn recv_serialized<T: DeserializeOwned + Send + Sync>(&self) -> std::io::Result<T> {
        let packet = &self.recv().await?;
        Ok(citadel_io::decode::deserialize(packet)
            .map_err(|err| std::io::Error::new(std::io::ErrorKind::InvalidInput, err))?)
    }

    /// Waits until a valid packet gets received, discarding any invalid packets packet
    async fn recv_until_serialized<T: DeserializeOwned + Send + Sync, F: Fn(&T) -> bool + Send>(
        &self,
        f: F,
    ) -> std::io::Result<T> {
        loop {
            match self.recv_serialized().await {
                Ok(packet) => {
                    if (f)(&packet) {
                        return Ok(packet);
                    }
                }

                Err(err) => {
                    log::warn!(target: "citadel", "Invalid packet type ... {err:?})");
                }
            }
        }
    }

    async fn send_serialized<T: Serialize + Send + Sync>(&self, t: T) -> std::io::Result<()> {
        let packet = &bincode::serialize(&t)
            .map_err(|err| std::io::Error::new(std::io::ErrorKind::InvalidInput, err))?;
        self.send_to_peer(packet).await
    }
}

impl<T: ReliableOrderedStreamToTarget> ReliableOrderedStreamToTargetExt for T {}

#[cfg(not(target_family = "wasm"))]
mod native_impls {
    use super::*;

    impl ConnAddr for citadel_io::tokio::net::TcpStream {
        fn local_addr(&self) -> std::io::Result<SocketAddr> {
            citadel_io::tokio::net::TcpStream::local_addr(self)
        }

        fn peer_addr(&self) -> std::io::Result<SocketAddr> {
            citadel_io::tokio::net::TcpStream::peer_addr(self)
        }
    }
}

#[async_trait]
impl<T: ReliableOrderedStreamToTarget + ?Sized> ReliableOrderedStreamToTarget for Arc<T> {
    async fn send_to_peer(&self, input: &[u8]) -> std::io::Result<()> {
        T::send_to_peer(self, input).await
    }

    async fn recv(&self) -> std::io::Result<Bytes> {
        T::recv(self).await
    }
}

#[cfg(not(target_family = "wasm"))]
pub mod simulator;
