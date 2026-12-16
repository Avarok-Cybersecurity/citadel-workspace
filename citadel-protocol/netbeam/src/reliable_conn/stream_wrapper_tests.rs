//! `StreamWrapper` keeps the trait's promises over a byte stream that does not: short writes,
//! reads that split and merge messages, cancellation mid-frame, and a real TCP pair whose send
//! buffer holds far less than one message.

use super::frame::{HEADER_LEN, MAX_FRAME_LEN};
use super::{ReliableOrderedStreamToTarget, StreamWrapper};
use citadel_io::tokio;
use citadel_io::tokio::io::{
    AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, DuplexStream, ReadBuf,
};
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

const HANG_GUARD: Duration = Duration::from_secs(30);
const SIZES: [usize; 8] = [0, 1, 2, 3, 7, 100, 10_000, 70_000];

/// A stream whose writes take 1, 3, then 7 bytes (cycling) and whose reads return at most 5.
struct Trickle {
    inner: DuplexStream,
    writes: usize,
}

impl AsyncWrite for Trickle {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        let cap = [1, 3, 7][self.writes % 3];
        self.writes += 1;
        let take = buf.len().min(cap);
        Pin::new(&mut self.inner).poll_write(cx, &buf[..take])
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

impl AsyncRead for Trickle {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        let mut small = [0u8; 5];
        let mut limited = ReadBuf::new(&mut small[..buf.remaining().min(5)]);
        let polled = Pin::new(&mut self.inner).poll_read(cx, &mut limited);
        buf.put_slice(limited.filled());
        polled
    }
}

fn trickle_pair() -> (StreamWrapper<Trickle>, StreamWrapper<Trickle>) {
    let (a, b) = tokio::io::duplex(64);
    let wrap = |inner| StreamWrapper::from(Trickle { inner, writes: 0 });
    (wrap(a), wrap(b))
}

fn message(len: usize) -> Vec<u8> {
    (0..len).map(|i| (i % 251) as u8).collect()
}

async fn guarded<F: std::future::Future>(f: F) -> F::Output {
    tokio::time::timeout(HANG_GUARD, f).await.expect("hung")
}

#[tokio::test]
async fn short_writes_deliver_every_byte_of_every_message() {
    let (tx, rx) = trickle_pair();
    let sender = async {
        for len in SIZES {
            tx.send_to_peer(&message(len)).await.unwrap();
        }
    };
    let receiver = async {
        for len in SIZES {
            assert_eq!(
                rx.recv().await.unwrap(),
                message(len),
                "message of {len} bytes"
            );
        }
    };
    guarded(async { tokio::join!(sender, receiver) }).await;
}

#[tokio::test]
async fn messages_sent_back_to_back_arrive_one_per_recv() {
    let (a, b) = tokio::io::duplex(1 << 20);
    let (tx, rx) = (StreamWrapper::from(a), StreamWrapper::from(b));
    tx.send_to_peer(b"first").await.unwrap();
    tx.send_to_peer(b"").await.unwrap();
    tx.send_to_peer(b"second").await.unwrap();
    assert_eq!(&rx.recv().await.unwrap()[..], b"first");
    assert_eq!(&rx.recv().await.unwrap()[..], b"");
    assert_eq!(&rx.recv().await.unwrap()[..], b"second");
}

#[tokio::test]
async fn a_recv_cancelled_mid_frame_loses_nothing() {
    let (mut raw, b) = tokio::io::duplex(1024);
    let rx = StreamWrapper::from(b);
    raw.write_all(&10u32.to_be_bytes()).await.unwrap();
    raw.write_all(b"01234").await.unwrap();
    let cancelled = tokio::time::timeout(Duration::from_millis(50), rx.recv()).await;
    assert!(cancelled.is_err(), "half a frame must not be returned");
    raw.write_all(b"56789").await.unwrap();
    assert_eq!(&guarded(rx.recv()).await.unwrap()[..], b"0123456789");
}

#[tokio::test]
async fn a_send_cancelled_mid_frame_is_finished_before_the_next() {
    let (a, mut raw) = tokio::io::duplex(16);
    let tx = Arc::new(StreamWrapper::from(a));
    let cancelled =
        tokio::time::timeout(Duration::from_millis(50), tx.send_to_peer(&message(1000))).await;
    assert!(
        cancelled.is_err(),
        "a 16-byte pipe cannot take the frame unread"
    );
    let next = tokio::spawn({
        let tx = tx.clone();
        async move { tx.send_to_peer(b"next").await }
    });
    let mut wire = vec![0u8; HEADER_LEN + 1000 + HEADER_LEN + 4];
    guarded(raw.read_exact(&mut wire)).await.unwrap();
    guarded(next).await.unwrap().unwrap();
    assert_eq!(&wire[..HEADER_LEN], &1000u32.to_be_bytes());
    assert_eq!(&wire[HEADER_LEN..HEADER_LEN + 1000], &message(1000)[..]);
    assert_eq!(
        &wire[HEADER_LEN + 1000..],
        &[0, 0, 0, 4, b'n', b'e', b'x', b't']
    );
}

#[tokio::test]
async fn a_pending_recv_does_not_block_a_send() {
    let (a, b) = tokio::io::duplex(1024);
    let (a, b) = (Arc::new(StreamWrapper::from(a)), StreamWrapper::from(b));
    let waiting = tokio::spawn({
        let a = a.clone();
        async move { a.recv().await }
    });
    tokio::task::yield_now().await;
    guarded(a.send_to_peer(b"ping")).await.unwrap();
    assert_eq!(&b.recv().await.unwrap()[..], b"ping");
    b.send_to_peer(b"pong").await.unwrap();
    assert_eq!(&guarded(waiting).await.unwrap().unwrap()[..], b"pong");
}

#[tokio::test]
async fn a_length_above_the_bound_is_refused_both_ways() {
    let (mut raw, b) = tokio::io::duplex(1024);
    let rx = StreamWrapper::from(b);
    raw.write_all(&u32::MAX.to_be_bytes()).await.unwrap();
    let err = rx.recv().await.unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidData);
    let tx = StreamWrapper::from(tokio::io::duplex(1024).0);
    let err = tx
        .send_to_peer(&vec![0u8; MAX_FRAME_LEN + 1])
        .await
        .unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidData);
}

#[tokio::test]
async fn a_stream_that_ends_mid_frame_is_an_error_not_a_message() {
    let (mut raw, b) = tokio::io::duplex(1024);
    let rx = StreamWrapper::from(b);
    raw.write_all(&[0, 0, 0, 9, 1, 2]).await.unwrap();
    drop(raw);
    let err = rx.recv().await.unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::UnexpectedEof);
}
