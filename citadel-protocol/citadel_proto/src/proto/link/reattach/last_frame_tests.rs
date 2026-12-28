//! A server's last frame on a path its client has sent ahead on (`write_last_frame`).
//!
//! A socket closed with bytes it never read is reset, not ended, and a reset end may discard what
//! it had received but not yet read: Windows does, so a zero-RTT client lost the refusal it was
//! sent and reported the path as ended before its answer. Over real TCP, every platform shows the
//! reset as the read after the frame failing; an orderly close shows it as a clean end.

use super::frame::{read_frame, write_frame, write_last_frame, Linger};
use citadel_io::tokio::io::{AsyncReadExt, AsyncWriteExt};
use citadel_io::tokio::net::{TcpListener, TcpStream};
use std::time::Duration;

const ANSWER: &[u8] = b"refused: not held";
/// More than the server reads: it reads none of it, as a server refusing a resume reads nothing
/// past the resume.
const AHEAD: usize = 64 * 1024;
const PATIENCE: Duration = Duration::from_secs(10);
const WAIT: Linger = Linger {
    at_most: PATIENCE,
    max_bytes: 1024 * 1024,
};

/// The client's view: the frame, or why it was not read, then how the stream ended. It sends ahead first and
/// waits for the server to have closed before it reads, as a client on a slow path would.
async fn client_after(
    server_close: impl FnOnce(TcpStream) -> futures::future::BoxFuture<'static, ()>,
) -> (std::io::Result<Vec<u8>>, std::io::Result<usize>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let mut client = TcpStream::connect(addr).await.unwrap();
    let (server, _) = listener.accept().await.unwrap();
    client.write_all(&vec![7u8; AHEAD]).await.unwrap();
    client.flush().await.unwrap();
    // Let the bytes reach the server's receive buffer before it closes over them.
    citadel_io::tokio::time::sleep(Duration::from_millis(100)).await;
    let served = citadel_io::tokio::spawn(server_close(server));
    citadel_io::tokio::time::sleep(Duration::from_millis(100)).await;
    let frame = citadel_io::tokio::time::timeout(PATIENCE, read_frame(&mut client, 1024))
        .await
        .expect("no frame")
        .map(|body| body.to_vec());
    let mut rest = [0u8; 16];
    let end = citadel_io::tokio::time::timeout(PATIENCE, client.read(&mut rest))
        .await
        .expect("the stream never ended");
    drop(client);
    citadel_io::tokio::time::timeout(PATIENCE, served)
        .await
        .expect("the server never finished closing")
        .unwrap();
    (frame, end)
}

#[citadel_io::tokio::test]
async fn a_last_frame_reaches_a_client_that_sent_ahead_and_the_path_ends_cleanly() {
    let (frame, end) = client_after(|mut server| {
        Box::pin(async move { write_last_frame(&mut server, ANSWER, WAIT).await.unwrap() })
    })
    .await;
    assert_eq!(frame.expect("the last frame was lost"), ANSWER);
    assert_eq!(
        end.expect("the path was reset, not ended"),
        0,
        "the path did not end"
    );
}

/// Negative control: the close it replaces, a write and a drop, resets the path, and the client
/// does not get both the frame and a clean end.
#[citadel_io::tokio::test]
async fn a_frame_written_then_dropped_over_unread_bytes_resets_the_path() {
    let (frame, end) = client_after(|mut server| {
        Box::pin(async move { write_frame(&mut server, ANSWER).await.unwrap() })
    })
    .await;
    let orderly = frame.as_deref().ok() == Some(ANSWER) && matches!(end, Ok(0));
    assert!(
        !orderly,
        "a dropped stream ended in order: {frame:?}, {end:?}"
    );
}

/// The client is still sending when it reads, after longer than a short drain: a zero-RTT client
/// on a busy single-threaded node, its journal and keep-alives still going out. A server that
/// stopped draining by then has dropped the socket, its kernel resets the client's next bytes, and
/// the client loses the refusal it had not read yet. Control: linger `DRAIN_DEADLINE` (500 ms).
#[citadel_io::tokio::test]
async fn a_last_frame_reaches_a_client_that_reads_it_only_after_sending_more() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let mut client = TcpStream::connect(addr).await.unwrap();
    let (mut server, _) = listener.accept().await.unwrap();
    client.write_all(&vec![7u8; AHEAD]).await.unwrap();
    let served = citadel_io::tokio::spawn(async move {
        write_last_frame(&mut server, ANSWER, WAIT).await.unwrap()
    });
    citadel_io::tokio::time::sleep(Duration::from_millis(1500)).await;
    let _ = client.write_all(&vec![8u8; AHEAD]).await;
    citadel_io::tokio::time::sleep(Duration::from_millis(200)).await;
    let frame = citadel_io::tokio::time::timeout(PATIENCE, read_frame(&mut client, 1024))
        .await
        .expect("no frame")
        .map(|body| body.to_vec());
    assert_eq!(frame.expect("the last frame was lost"), ANSWER);
    // Where the reset keeps what was received (not Windows), it still shows as the next read.
    let mut rest = [0u8; 16];
    let end = citadel_io::tokio::time::timeout(PATIENCE, client.read(&mut rest))
        .await
        .expect("the stream never ended");
    assert_eq!(end.expect("the path was reset, not ended"), 0);
    drop(client);
    citadel_io::tokio::time::timeout(PATIENCE, served)
        .await
        .expect("the server never finished closing")
        .unwrap();
}

/// A client that never stops sending is read up to the bound, then let go. Control: drop the bound
/// from `write_last_frame`: it reads on until its time is up.
#[citadel_io::tokio::test]
async fn a_client_that_never_stops_sending_is_let_go_at_the_byte_bound() {
    let (mut client, mut server) = citadel_io::tokio::io::duplex(8 * 1024);
    let wait = Linger {
        at_most: Duration::from_secs(3600),
        max_bytes: AHEAD,
    };
    let served = async {
        write_last_frame(&mut server, ANSWER, wait).await.unwrap();
        drop(server);
    };
    let sending = async {
        let mut sent = 0;
        while client.write_all(&[7u8; 1024]).await.is_ok() {
            sent += 1024;
        }
        sent
    };
    let both = async { citadel_io::tokio::join!(served, sending) };
    let ((), sent) = citadel_io::tokio::time::timeout(PATIENCE, both)
        .await
        .expect("it was read without end");
    assert!((AHEAD..=AHEAD + 16 * 1024).contains(&sent), "{sent}");
}
