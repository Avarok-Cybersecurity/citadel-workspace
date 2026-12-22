//! A finished writer writes what was queued even when its runtime ran nothing for longer than the
//! grace: the grace counts the writer's own time.
//!
//! The writer's task is put on a runtime of its own, whose one thread the test then blocks for
//! twice the grace, while `finish` is called from the test's runtime. Kept on the caller's clock,
//! the grace ran out before the writer was ever run, and it was stopped with the reply queued: a
//! session's refusal reached the peer as the connection ending. That needs the threaded build,
//! where a task is spawned onto whichever runtime is current.

use super::WriterTask;
use crate::proto::misc::native_io::NativeIO;
use crate::proto::misc::net::GenericNetworkStream;
use crate::proto::misc::safe_split_stream;
use crate::proto::outbound_primary::budgeted_primary_channel;
use crate::proto::packet::HeaderObfuscator;
use crate::proto::traffic::meter::{C2sMeter, StreamMeter};
use crate::proto::traffic::NodeTraffic;
use bytes::BytesMut;
use citadel_crypt::ratchets::stacked::StackedRatchet;
use citadel_io::tokio::net::{TcpListener, TcpStream};
use citadel_io::tokio::runtime::Builder;
use citadel_io::tokio::sync::oneshot;
use citadel_types::crypto::HeaderObfuscatorSettings;
use futures::StreamExt;
use std::time::Duration;

const GRACE: Duration = Duration::from_millis(50);

/// The frames the peer reads until the writer's end closes the stream.
async fn frames_read(peer: TcpStream) -> Vec<BytesMut> {
    let (_write, mut read) = safe_split_stream(GenericNetworkStream::OrderedReliable(peer));
    let mut frames = Vec::new();
    while let Ok(Some(Ok(frame))) =
        citadel_io::time::timeout(Duration::from_secs(5), read.next()).await
    {
        frames.push(frame);
    }
    frames
}

#[citadel_io::tokio::test(flavor = "current_thread")]
async fn a_finished_writer_writes_a_reply_its_runtime_had_not_run_it_for() {
    // The writer's runtime: one thread, which blocks for twice the grace once told to.
    let runtime = Builder::new_current_thread().enable_all().build().unwrap();
    let writers = runtime.handle().clone();
    let (stall, stalled) = oneshot::channel::<()>();
    let (stalling, is_stalling) = std::sync::mpsc::channel::<()>();
    let (end, ended) = oneshot::channel::<()>();
    let thread = std::thread::spawn(move || {
        runtime.block_on(async move {
            let _ = stalled.await;
            stalling.send(()).unwrap();
            std::thread::sleep(GRACE * 2);
            let _ = ended.await;
        })
    });

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (ours, theirs) = futures::join!(
        TcpStream::connect(listener.local_addr().unwrap()),
        listener.accept()
    );
    let (write, _read) = safe_split_stream(GenericNetworkStream::OrderedReliable(ours.unwrap()));
    let (queue, mut outbound) = budgeted_primary_channel(1 << 20, None);
    let mut writer = WriterTask::idle(&mut outbound);
    {
        let _writers = writers.enter();
        writer.restart::<StackedRatchet, NativeIO>(
            write,
            HeaderObfuscator::new(true, HeaderObfuscatorSettings::Disabled),
            StreamMeter::ClientServer(C2sMeter::new(NodeTraffic::default(), None)),
            None,
        );
    }
    stall.send(()).unwrap();
    is_stalling.recv().unwrap();

    let reply = BytesMut::from(&b"the handle is already taken"[..]);
    queue.unbounded_send(reply.clone()).unwrap();
    writer.finish(&queue, GRACE).await;
    drop(writer);

    let frames = frames_read(theirs.unwrap().0).await;
    end.send(()).unwrap();
    thread.join().unwrap();
    assert!(
        frames.iter().any(|frame| frame[..] == reply[..]),
        "the reply never reached the peer: {frames:?}"
    );
}
