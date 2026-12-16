//! The primary-port packets whose handlers await: connect, register, keep-alive, disconnect,
//! deregister, preconnect and peer commands.
//!
//! [`super::raw_primary_packet::route_raw_packet`] handles every other packet without a future,
//! and hands these over as an [`AwaitingPacket`]. Each handler is boxed: inline, the largest of
//! their states would set the size of every awaiting frame's future.

use super::includes::*;
use crate::error::NetworkError;
use crate::proto::group_lane::Turn;
use crate::proto::misc::platform_ops::PlatformOps;
use citadel_crypt::ratchets::Ratchet;

/// The primary commands whose handlers await.
#[derive(Copy, Clone, Debug)]
pub(crate) enum AwaitingCommand {
    Register,
    Connect,
    KeepAlive,
    Disconnect,
    Deregister,
    PreConnect,
    PeerCmd,
}

impl AwaitingCommand {
    /// The command's handler awaits; `None` for every command handled without awaiting.
    pub(crate) fn of(cmd_primary: u8) -> Option<Self> {
        use packet_flags::cmd::primary::*;
        Some(match cmd_primary {
            DO_REGISTER => Self::Register,
            DO_CONNECT => Self::Connect,
            KEEP_ALIVE => Self::KeepAlive,
            DO_DISCONNECT => Self::Disconnect,
            DO_DEREGISTER => Self::Deregister,
            DO_PRE_CONNECT => Self::PreConnect,
            PEER_CMD => Self::PeerCmd,
            _ => return None,
        })
    }
}

/// A packet routed to a handler that awaits, with what was read from its header.
pub(crate) struct AwaitingPacket {
    pub(crate) command: AwaitingCommand,
    pub(crate) cmd_aux: u8,
    pub(crate) packet: HdpPacket,
    pub(crate) remote_peer: SocketAddr,
    pub(crate) header_entropy_bank_vers: u32,
    pub(crate) endpoint_cid_info: Option<(u64, u64)>,
    pub(crate) group_turn: Option<Turn>,
}

#[cfg_attr(feature = "localhost-testing", tracing::instrument(
    level = "trace",
    target = "citadel",
    skip_all,
    ret,
    err,
    fields(is_server=session.is_server, command=?awaiting.command)
))]
pub(crate) async fn process_awaiting<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    awaiting: AwaitingPacket,
) -> Result<PrimaryProcessorResult, NetworkError> {
    let AwaitingPacket {
        command,
        cmd_aux,
        packet,
        remote_peer,
        header_entropy_bank_vers: vers,
        endpoint_cid_info,
        group_turn,
    } = awaiting;
    match command {
        AwaitingCommand::Register => {
            Box::pin(super::register_packet::process_register(
                session,
                packet,
                remote_peer,
            ))
            .await
        }
        AwaitingCommand::Connect => {
            Box::pin(super::connect_packet::process_connect(
                session, packet, vers,
            ))
            .await
        }
        AwaitingCommand::KeepAlive => {
            Box::pin(super::keep_alive_packet::process_keep_alive(
                session, packet, vers,
            ))
            .await
        }
        AwaitingCommand::Disconnect => {
            Box::pin(super::disconnect_packet::process_disconnect(
                session, packet, vers,
            ))
            .await
        }
        AwaitingCommand::Deregister => {
            Box::pin(super::deregister_packet::process_deregister(
                session, packet, vers,
            ))
            .await
        }
        AwaitingCommand::PreConnect => {
            Box::pin(super::preconnect_packet::process_preconnect(
                session, packet, vers,
            ))
            .await
        }
        AwaitingCommand::PeerCmd => {
            Box::pin(super::peer::peer_cmd_packet::process_peer_cmd(
                session,
                cmd_aux,
                packet,
                vers,
                endpoint_cid_info,
                group_turn,
            ))
            .await
        }
    }
}
