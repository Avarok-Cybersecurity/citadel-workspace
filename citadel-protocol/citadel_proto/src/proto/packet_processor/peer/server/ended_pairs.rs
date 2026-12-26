//! The server's part in saying why a contact went away: it keeps each pair that ends, from both
//! sides (`citadel_user::backend::ended_pairs`), and answers an account's `GetEndedPairs` with
//! its own. A server whose settings keep no record answers `None`, which a client reads as
//! "unknown", as it would from a server too old to be asked.

use super::super::peer_cmd_packet::reply_to_sender;
use crate::error::NetworkError;
use crate::prelude::PeerSignal;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet_processor::PrimaryProcessorResult;
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use crate::proto::session_resume_store::now_ms;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::crypto::SecurityLevel;
use citadel_user::backend::ended_pairs;

/// `ended_by` ended its pair with `other`; kept only when this server keeps such records.
pub(crate) async fn record<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    ended_by: u64,
    other: u64,
) -> Result<(), NetworkError> {
    let Some(retention) = session.account_manager.get_misc_settings().ended_pairs else {
        return Ok(());
    };
    let pers = session.account_manager.get_persistence_handler();
    ended_pairs::on_ended(pers, &retention, ended_by, other, now_ms()?).await?;
    Ok(())
}

/// Answers the signed-in account's question with the pairs it was in that ended.
pub(crate) async fn answer<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    session_cid: u64,
    reply: (&R, Ticket, i64, SecurityLevel),
) -> Result<PrimaryProcessorResult, NetworkError> {
    let (sess_ratchet, ticket, timestamp, security_level) = reply;
    let ended = match session.account_manager.get_misc_settings().ended_pairs {
        Some(retention) => {
            let pers = session.account_manager.get_persistence_handler();
            Some(ended_pairs::of(pers, &retention, session_cid, now_ms()?).await?)
        }
        None => None,
    };
    let signal = PeerSignal::GetEndedPairs { session_cid, ended };
    reply_to_sender(signal, sess_ratchet, ticket, timestamp, security_level)
}
