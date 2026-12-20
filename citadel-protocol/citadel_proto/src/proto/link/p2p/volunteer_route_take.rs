//! The PeerRelay stage (`volunteer_route`): takes the route the keeper holds, once both ends
//! confirm over it that each took it.

use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::timeout;
use citadel_link::{Millis, PathFailure, StageFailure, TimedStage};

use super::context::P2pLinkContext;
use super::handles::OpenedRoute;
use super::resume::join_stage;
use crate::proto::misc::net::GenericNetworkStream;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::quic_binding::seen;

/// What each end sends over the taken route before either attaches it.
const TAKEN: [u8; 4] = *b"VRTK";

/// The PeerRelay stage: takes the held route, and both ends confirm over it that each took it.
/// An end that runs the stage alone ends the route when it gives up, so the other can never take
/// it later: both ends attach it, or neither does.
pub(crate) async fn take_stage<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
    stage: TimedStage,
    now: Millis,
) -> Result<OpenedRoute, PathFailure> {
    let at = stage.stage;
    let failed = |failure| PathFailure { stage: at, failure };
    let held = ctx.volunteer_route.take();
    let held = held.ok_or(failed(StageFailure::Unsupported))?;
    ctx.cell.volunteer_slot().cleared();
    let (mut path, local) = held.into_route();
    confirm_taken(&mut path.stream, stage.timeout)
        .await
        .map_err(failed)?;
    join_stage(ctx, seen(local, &path.stream), now, at).await?;
    Ok(OpenedRoute::PeerRelay(path))
}

/// Both ends took the route within `within`; otherwise this end ends it, so the other cannot
/// take it later.
pub(crate) async fn confirm_taken(
    stream: &mut GenericNetworkStream,
    within: std::time::Duration,
) -> Result<(), StageFailure> {
    let failure = match timeout(within, both_took(stream)).await {
        Ok(Ok(())) => return Ok(()),
        Ok(Err(_)) => StageFailure::Signalling,
        Err(_) => StageFailure::Timeout,
    };
    end_route(stream);
    Err(failure)
}

/// Ends a route's QUIC connection at once, for both ends.
fn end_route(stream: &GenericNetworkStream) {
    if let GenericNetworkStream::P2P(_, _, _, Some(conn), _) = stream {
        conn.close(0u32.into(), b"not taken");
    }
}

/// Whether both ends took the route: each sends [`TAKEN`] over it and reads the other's.
async fn both_took(stream: &mut GenericNetworkStream) -> std::io::Result<()> {
    use citadel_io::tokio::io::{AsyncReadExt, AsyncWriteExt};
    stream.write_all(&TAKEN).await?;
    stream.flush().await?;
    let mut got = [0u8; TAKEN.len()];
    stream.read_exact(&mut got).await?;
    match got == TAKEN {
        true => Ok(()),
        false => Err(std::io::ErrorKind::InvalidData.into()),
    }
}
