//! `StreamWrapper<TcpStream>` over a real socket pair whose send buffer holds a small fraction of
//! one message: every byte arrives, one message per `recv`, and the framing is the one a
//! `LengthDelimitedCodec` peer reads and writes.
//!
//! The raw `TcpStream` impl this replaces returned `Ok` from a 4 MiB send after 65,328 bytes
//! (one `try_write`) and handed back `"firstsecond"` from the first `recv`.

#![cfg(not(target_family = "wasm"))]

use bytes::Bytes;
use citadel_io::tokio;
use citadel_io::tokio::net::{TcpListener, TcpSocket, TcpStream};
use citadel_io::tokio_util::codec::{FramedRead, LengthDelimitedCodec};
use futures::{SinkExt, StreamExt};
use netbeam::reliable_conn::{ConnAddr, ReliableOrderedStreamToTarget, StreamWrapper};
use std::time::Duration;

const HANG_GUARD: Duration = Duration::from_secs(60);
const BIG: usize = 4 * 1024 * 1024;

async fn tcp_pair() -> (TcpStream, TcpStream) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let socket = TcpSocket::new_v4().unwrap();
    socket.set_send_buffer_size(1024).unwrap();
    let (dialed, accepted) = tokio::join!(socket.connect(addr), listener.accept());
    (dialed.unwrap(), accepted.unwrap().0)
}

fn message(len: usize, seed: u8) -> Vec<u8> {
    (0..len)
        .map(|i| (i as u8).wrapping_mul(31).wrapping_add(seed))
        .collect()
}

#[tokio::test]
async fn messages_far_larger_than_the_send_buffer_arrive_whole_and_in_order() {
    let (dialed, accepted) = tcp_pair().await;
    let (tx, rx) = (StreamWrapper::from(dialed), StreamWrapper::from(accepted));
    assert_eq!(tx.peer_addr().unwrap(), rx.local_addr().unwrap());
    let sizes = [BIG, 1, 0, 300_000, 5];
    let sender = async {
        for (i, len) in sizes.into_iter().enumerate() {
            tx.send_to_peer(&message(len, i as u8)).await.unwrap();
        }
    };
    let receiver = async {
        for (i, len) in sizes.into_iter().enumerate() {
            let got = rx.recv().await.unwrap();
            assert_eq!(got.len(), len, "message {i}");
            assert!(
                got[..] == message(len, i as u8)[..],
                "message {i} corrupted"
            );
        }
    };
    tokio::time::timeout(HANG_GUARD, async { tokio::join!(sender, receiver) })
        .await
        .expect("hung");
}

#[tokio::test]
async fn the_frames_are_the_ones_a_length_delimited_codec_peer_speaks() {
    let (dialed, accepted) = tcp_pair().await;
    let ours = StreamWrapper::from(dialed);
    let (read, write) = accepted.into_split();
    #[expect(
        clippy::disallowed_methods,
        reason = "a test peer reading two frames it bounds by the codec's own 8 MiB default"
    )]
    let mut theirs_in = FramedRead::new(read, LengthDelimitedCodec::new());
    let mut theirs_out = LengthDelimitedCodec::builder().new_write(write);

    let sending = async {
        ours.send_to_peer(b"from us").await.unwrap();
        ours.send_to_peer(&message(BIG, 9)).await.unwrap();
    };
    let reading = async {
        let first = theirs_in.next().await.unwrap().unwrap();
        assert_eq!(&first[..], b"from us");
        let second = theirs_in.next().await.unwrap().unwrap();
        assert!(second[..] == message(BIG, 9)[..]);
    };
    tokio::time::timeout(HANG_GUARD, async { tokio::join!(sending, reading) })
        .await
        .expect("hung");

    theirs_out
        .send(Bytes::from_static(b"from them"))
        .await
        .unwrap();
    theirs_out.send(Bytes::new()).await.unwrap();
    assert_eq!(&ours.recv().await.unwrap()[..], b"from them");
    assert_eq!(&ours.recv().await.unwrap()[..], b"");
}
