//! A transfer whose source fails to read part-way ends with that error on the group channel, so
//! the sender never reports a truncated transfer as complete.
#![cfg(not(target_family = "wasm"))]

#[path = "support/failing_source.rs"]
mod failing_source;

use citadel_crypt::misc::CryptError;
use citadel_crypt::scramble::async_source::AsyncObjectStream;
use citadel_crypt::scramble::streaming_crypt_scrambler::{FixedSizedSource, ObjectSource};
use citadel_io::tokio;
use failing_source::{run, run_with, Failing, GROUP};
use std::time::Duration;

#[tokio::test]
async fn a_source_that_reads_fully_delivers_every_group() {
    assert_eq!(
        run(Failing {
            readable: 3 * GROUP,
            fail: true
        })
        .await,
        (3, false)
    );
}

#[tokio::test]
async fn a_source_that_fails_part_way_ends_the_transfer_with_an_error() {
    assert_eq!(
        run(Failing {
            readable: GROUP,
            fail: true
        })
        .await,
        (1, true)
    );
}

#[tokio::test]
async fn a_source_that_ends_early_ends_the_transfer_with_an_error() {
    assert_eq!(
        run(Failing {
            readable: GROUP + 10,
            fail: false
        })
        .await,
        (1, true)
    );
}

/// The group queue is full whenever the session is waiting on the receiver, which is most of a
/// transfer. An error raised then must wait for room, not be dropped: a dropped error closes the
/// channel as if every group had been sent.
#[tokio::test]
async fn a_failure_while_the_queue_is_full_still_ends_the_transfer_with_an_error() {
    let failing = Failing {
        readable: GROUP,
        fail: true,
    };
    assert_eq!(
        run_with(failing, 1, Duration::from_millis(500)).await,
        (1, true)
    );
}

/// The same source read asynchronously, as a browser's stores are. `try_get_stream` is refused, so
/// a pass proves the asynchronous path was taken.
struct Promised(Failing);

struct PromisedStream(Failing);

#[async_trait::async_trait]
impl AsyncObjectStream for PromisedStream {
    fn length(&self) -> u64 {
        3 * GROUP as u64
    }
    async fn next_exact(&mut self, len: usize) -> std::io::Result<Vec<u8>> {
        tokio::task::yield_now().await;
        if self.0.readable < len {
            return Err(std::io::ErrorKind::UnexpectedEof.into());
        }
        self.0.readable -= len;
        Ok(vec![7; len])
    }
}

impl ObjectSource for Promised {
    fn try_get_stream(&mut self) -> Result<Box<dyn FixedSizedSource>, CryptError> {
        Err(CryptError::encrypt("read asynchronously only".to_string()))
    }
    fn try_get_async_stream(&mut self) -> Option<Result<Box<dyn AsyncObjectStream>, CryptError>> {
        Some(Ok(Box::new(PromisedStream(Failing {
            readable: self.0.readable,
            fail: true,
        }))))
    }
    fn get_source_name(&self) -> Result<String, CryptError> {
        self.0.get_source_name()
    }
    fn path(&self) -> Option<std::path::PathBuf> {
        None
    }
}

fn promised(readable: usize) -> Promised {
    Promised(Failing {
        readable,
        fail: true,
    })
}

#[tokio::test]
async fn an_asynchronous_source_delivers_every_group() {
    assert_eq!(run(promised(3 * GROUP)).await, (3, false));
}

/// Boxed is how the protocol holds every source, so the box must forward the stream.
#[tokio::test]
async fn a_boxed_asynchronous_source_is_still_asynchronous() {
    let boxed: Box<dyn ObjectSource> = Box::new(promised(3 * GROUP));
    assert_eq!(run(boxed).await, (3, false));
}

#[tokio::test]
async fn an_asynchronous_source_that_fails_part_way_ends_the_transfer_with_an_error() {
    assert_eq!(run(promised(GROUP + 10)).await, (1, true));
}

/// An empty file is one group, so the receiver has something to finish on.
#[tokio::test]
async fn an_empty_source_is_one_group() {
    let empty = citadel_crypt::scramble::streaming_crypt_scrambler::BytesSource::from(Vec::new());
    assert_eq!(run(empty).await, (1, false));
}
