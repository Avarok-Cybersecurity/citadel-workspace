//! One stream's run of a session (`super::swap::run_links`): its writer on a task of its own, its
//! reader merged across a Migrate's two paths (`super::merge`, `super::swap_cut`), until the run
//! ends and says how. What it read and is still being handled then is the session's to finish.

use super::journal::StreamJournal;
use super::merge::{Frames, MergedReader};
use super::reattach::frame::Preface;
use super::reattach::v3::zero_rtt::client_reads_answer;
use super::server_look::look_at_server;
use super::session_link::Swapped;
use super::swap::client_leaves;
use super::swap::Ended;
use super::swap_cut::{adopt, merge_link, MigrateHandoff, Paths};
use super::writer_task::WriterTask;
use crate::proto::link::drain::DRAIN_DEADLINE;
use crate::proto::misc;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::outbound_sender::OutboundPrimaryStreamReceiver;
use crate::proto::packet::HeaderObfuscator;
use crate::proto::session::{CitadelSession, FINAL_REPLY_FLUSH_GRACE};
use crate::proto::session_inbound::{read_stream, stream_error, Handling, InboundStream};
use crate::proto::session_inbound_frame::InboundFrame;
use crate::proto::traffic::meter::StreamMeter;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::broadcast;
use citadel_io::tokio::sync::mpsc::UnboundedReceiver;
use citadel_io::NetworkError;
use futures::StreamExt;
use std::future::Future;

/// The streams a run can be handed: a server's reattached or migrated one, a client's migrate.
pub(super) struct Arrivals<'a, T: PlatformOps> {
    pub(super) incoming: &'a mut Option<UnboundedReceiver<Swapped<T>>>,
    pub(super) handoffs: &'a mut Option<UnboundedReceiver<MigrateHandoff<T>>>,
}

/// The frames already read from a stream, then the rest of it.
fn frames_of<T: PlatformOps>(
    mut reader: misc::PrimaryStreamReader<T::Stream>,
    preface: Option<Preface>,
) -> Frames {
    let first = match preface {
        Some(Preface::Frame(frame)) => vec![frame],
        Some(Preface::Frames(frames)) => frames,
        Some(Preface::Prefix(prefix)) => {
            reader.read_buffer_mut().extend_from_slice(&prefix);
            vec![]
        }
        Some(Preface::Migrate { .. }) | None => vec![],
    };
    Box::pin(futures::stream::iter(first.into_iter().map(Ok)).chain(reader))
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn run_one<R: Ratchet, T: PlatformOps, H, F>(
    session: &CitadelSession<R, T>,
    handling: &mut Handling<H, F>,
    mut stream: T::Stream,
    preface: Option<Preface>,
    outbound: &mut OutboundPrimaryStreamReceiver,
    meter: &StreamMeter,
    stopper: &mut broadcast::Receiver<()>,
    arrivals: Arrivals<'_, T>,
) -> Ended<T::Stream>
where
    H: Fn(InboundFrame) -> F,
    F: Future<Output = std::io::Result<()>>,
{
    let Arrivals { incoming, handoffs } = arrivals;
    // Until it closes, the node's stop waits on this stream (`OutboundDrain::stream`).
    let _open = session.outbound_drain.stream();
    // A migrated stream handed over between runs (`server_hold`) continues the last stream's
    // obfuscation, as one handed over during a run does: its client sends no new key.
    let migrated = match preface {
        Some(Preface::Migrate {
            attempt,
            path_nonce,
        }) => Some((attempt, path_nonce)),
        _ => None,
    };
    let kept = migrated.and_then(|_| session.link.obfuscator().clone());
    let obfuscator = kept.unwrap_or_else(|| {
        HeaderObfuscator::new(session.is_server, session.header_obfuscator_settings)
    });
    *session.link.obfuscator() = Some(obfuscator.clone());
    let mut journal = match StreamJournal::start(session) {
        Ok(journal) => journal,
        Err(err) => return Ended::Unresumable(err),
    };
    let rebinder = session.session_manager.local_rebinder();
    let mut left_behind = T::left_behind(&stream, &rebinder, session.use_of_server());
    let mut doubts = rebinder.doubts();
    // On its own task (`writer_task`); stopped, not dropped, so the queue comes back for the
    // next stream.
    let mut writer = WriterTask::idle(outbound);
    let (old, migrated) = match migrated {
        Some(migrate) => (
            Box::pin(futures::stream::empty()) as Frames,
            Some((stream, migrate)),
        ),
        None => {
            adopt(session, &mut stream);
            let (write, read) = misc::safe_split_stream(stream);
            let (obfuscator, meter) = (obfuscator.clone(), meter.clone());
            writer.restart::<R, T>(write, obfuscator, meter, journal.writer());
            (frames_of::<T>(read, preface), None)
        }
    };
    let (merged, to_reader) = MergedReader::<R>::new(old, merge_link(session));
    let mut paths = Paths {
        session,
        writer: &mut writer,
        obfuscator: &obfuscator,
        meter,
        journal: &mut journal,
        to_reader: &to_reader,
    };
    if let Some((stream, migrate)) = migrated {
        if let Err(err) = paths.server_moves(stream, migrate).await {
            writer.stop().await;
            return Ended::Stream(Err(err));
        }
    }
    // A resume sent ahead (`reattach::v3::zero_rtt`): its answer is the stream's first frame.
    let pending = session.link.pending().take();
    let mut stream = InboundStream {
        frames: merged,
        obfuscator: obfuscator.clone(),
        meter: meter.clone(),
        generation: journal.generation,
        peer_cid: None,
    };
    let reader = async move {
        if let Some(pending) = pending {
            let answer = client_reads_answer(session, pending, &mut stream.frames);
            match handling.beside(answer).await {
                Ok(answered) => answered?,
                Err(err) => return stream_error(session, err, None),
            }
        }
        read_stream(session, stream, handling).await
    };
    citadel_io::tokio::pin!(reader);
    let repath = session.link.repath.notified();
    citadel_io::tokio::pin!(repath);
    let ended = loop {
        let mut paths = Paths {
            session,
            writer: &mut writer,
            obfuscator: &obfuscator,
            meter,
            journal: &mut journal,
            to_reader: &to_reader,
        };
        let displaced = async {
            match incoming.as_mut() {
                Some(incoming) => incoming.recv().await,
                None => std::future::pending().await,
            }
        };
        let handoff = async {
            match handoffs.as_mut() {
                Some(handoffs) => handoffs.recv().await,
                None => std::future::pending().await,
            }
        };
        // Which half ended the run, not merely that one did: a refused registration and a
        // hang-up both end `Ok(())`, and only one may reach the caller as an error. Biased,
        // writer first and reader last. A writer that ends cleanly had its queue closed by the
        // session, which has nothing left to hold. Every arm but the writer's stops it before
        // the run ends, which hands the queue back.
        break citadel_io::tokio::select! {
            biased;
            res = &mut *paths.writer => match res {
                // Every queued frame is out and this side has ended (FIN): read on until the
                // peer closes too, so this end is not reset with its bytes unread.
                Ok(()) => {
                    if citadel_io::time::timeout(DRAIN_DEADLINE, &mut reader).await.is_err() {
                        log::warn!(target: "citadel", "The peer did not close within the drain's deadline");
                    }
                    Ended::Finished
                }
                // A peer that closed after its last send breaks the pipe for what this end
                // writes, yet what it sent is still to be read: the reader takes it first.
                Err(err) => {
                    let _ = citadel_io::time::timeout(DRAIN_DEADLINE, &mut reader).await;
                    Ended::Stream(Err(err))
                }
            },
            res = stopper.recv() => {
                super::swap::stopped(session, paths.writer, &mut reader).await;
                Ended::Deliberate(res.map(|_| ()).map_err(|err| NetworkError::generic(err.to_string())))
            }
            // The node keeps the sender for as long as it runs.
            Ok(()) = doubts.changed() => {
                look_at_server(session);
                continue;
            }
            () = &mut repath => Ended::Stream(Err(NetworkError::msg("the path was found dead"))),
            () = client_leaves(session, left_behind.clone()) => {
                log::info!(target: "citadel", "This device's network changed under C2S session {:?}: reopening its path", session.session_cid.get());
                Ended::Stream(Err(NetworkError::msg("this device's network changed")))
            }
            Some((stream, preface)) = displaced => match preface {
                Some(Preface::Migrate { attempt, path_nonce }) => {
                    match paths.server_moves(stream, (attempt, path_nonce)).await {
                        Ok(()) => continue,
                        Err(err) => Ended::Stream(Err(err)),
                    }
                }
                preface => Ended::Displaced(stream, preface),
            },
            Some(handoff) = handoff => {
                let next = (!handoff.done.is_closed())
                    .then(|| T::left_behind(&handoff.stream, &rebinder, session.use_of_server()));
                match paths.client_moves(handoff).await {
                Ok(()) => {
                    left_behind = next.unwrap_or(left_behind);
                    continue
                }
                Err(err) => Ended::Stream(Err(err)),
            }},
            res = &mut reader => Ended::Stream(res),
        };
    };
    // A session that ended with a reply queued (a refusal, a disconnect's FINAL) writes it before
    // the writer goes, on the writer's clock: stopped here, a reply the runtime had not yet run
    // the writer for was dropped, and the peer read an EOF in place of it.
    match session
        .to_primary_stream
        .as_ref()
        .filter(|queue| queue.take_ends_with_reply())
    {
        Some(queue) => writer.finish(queue, FINAL_REPLY_FLUSH_GRACE).await,
        None => writer.stop().await,
    }
    ended
}
