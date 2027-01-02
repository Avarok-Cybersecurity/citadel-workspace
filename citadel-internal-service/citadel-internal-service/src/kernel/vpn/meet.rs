//! An account and the server its person chose, before the two ever met (docs/plans/vpn/03 §3.9):
//! the agent asks the workspace server to confirm the account to that server, registers the
//! account with it, then has its one dialer reach it. One way
//! for every server, whatever node it is: an advertised exit or a member's own computer. Repeated
//! at the tunnel's own pace, each time it finds no connection to take.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, PeerRegisterFailure,
};
use citadel_sdk::prelude::Ratchet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

use crate::kernel::requests::peer::pair_heal::{pair, PairPlan};
use crate::kernel::requests::peer::register;
use crate::kernel::supervisor::Signal;
use crate::kernel::vpn::other_end::OtherEnd;
use crate::kernel::vpn::usable::may_reach;
use crate::kernel::CitadelWorkspaceService;

/// How long a tunnel's want of its server holds: renewed at every take that finds no ends, which
/// the tunnel's own retries repeat.
pub(crate) const REACH_FOR: Duration = Duration::from_secs(60);

/// Session `cid`'s way to the server its tunnel wants: registered first where it must be, then
/// wanted of the account's supervisor, which dials it. `listed_only`: the person chose among the
/// workspace's servers, and one its signed list does not name is left alone.
pub(crate) fn reach<T: IOInterface + Sync, R: Ratchet>(
    this: CitadelWorkspaceService<T, R>,
    cid: u64,
    listed_only: bool,
) -> Box<dyn Fn(u64) + Send> {
    let asking = Arc::new(AtomicBool::new(false));
    Box::new(move |server| {
        // The session is connected to the workspace's own server as it is.
        if OtherEnd::of(server).peer().is_none() {
            return;
        }
        let named = {
            let sessions = this.server_connection_map.read();
            let conn = sessions.get(&cid);
            conn.is_some_and(|conn| may_reach(&conn.vpn_servers, listed_only, server))
        };
        if !named {
            return;
        }
        super::confirm_me::ask(&this, cid, Some(server));
        // An exit may take longer to answer than the tunnel waits between its tries.
        if asking.swap(true, Ordering::AcqRel) {
            return;
        }
        let (this, asking) = (this.clone(), asking.clone());
        drop(crate::rt::spawn(async move {
            match introduce(&this, cid, server).await {
                Ok(()) => want(&this, cid, server),
                Err(why) => {
                    log::warn!(target: "citadel", "[VPN] {cid} is not registered with its server {server}: {why}")
                }
            }
            asking.store(false, Ordering::Release);
        }));
    })
}

pub(crate) fn want<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    server: u64,
) {
    let ttl = REACH_FOR;
    let interest = Signal::Interest { peer: server, ttl };
    this.supervisors.signal(cid, interest);
}

/// The account registered with `server`, asked now if it is not.
pub(crate) async fn introduce<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    server: u64,
) -> Result<(), String> {
    let windows = crate::kernel::membership::windows_of(this, cid);
    if pair(this.remote(), cid, server, windows).await? == PairPlan::Dial {
        return Ok(());
    }
    let settings = this
        .server_connection_map
        .read()
        .get(&cid)
        .map(|conn| conn.reconnect.session_security_settings)
        .ok_or("the session ended")?;
    let request = InternalServiceRequest::PeerRegister {
        request_id: Uuid::new_v4(),
        cid,
        peer_cid: server,
        session_security_settings: settings,
        connect_after_register: false,
        peer_session_password: None,
    };
    // Answered here: no window asked, so none is told.
    let answered = register::handle(this, Uuid::new_v4(), request).await;
    match answered.map(|answered| answered.response) {
        Some(InternalServiceResponse::PeerRegisterSuccess(_)) => {
            log::info!(target: "citadel", "[VPN] {cid} is registered with its server {server}");
            // Whatever a dial said before this, the server can be reached.
            this.supervisors.signal(cid, Signal::PeerReachable(server));
            Ok(())
        }
        Some(InternalServiceResponse::PeerRegisterFailure(PeerRegisterFailure {
            message, ..
        })) => Err(message),
        other => Err(format!("an answer that is none: {other:?}")),
    }
}
