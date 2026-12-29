//! A person's account lends this computer's line (docs/plans/vpn/07-exit.md §7.13): its exit is
//! started, changed and ended as the account's settings say. Whatever ends it, each member who
//! used it is told once that it is no longer offered, and the account's windows hear the reason
//! as the state it is in.

mod lent;
mod machine;
mod respond;
mod rules;

pub(crate) use lent::Lent;
pub(crate) use respond::{respond, tell};

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn_offer::{
    VpnCannotLend, VpnOffer, VpnOfferEnd, VpnOfferState,
};
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::Audience;
use lent::{by_itself, Running};
use std::time::Duration;
use tokio::sync::oneshot;

use super::offering::Offering;
use super::serve::{say_exit, serve, On, Over};
use super::standings::{ask_anew, recheck, settle, OfferedTo, Standings};
use crate::kernel::CitadelWorkspaceService;

/// How often the windows are told who uses the line, when that changed.
const USERS_EVERY: Duration = Duration::from_secs(2);

struct Session {
    lent: Lent,
    standings: Standings,
    offering: Offering,
    username: String,
}

fn session<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> Option<Session> {
    let sessions = this.server_connection_map.read();
    let conn = sessions.get(&cid)?;
    Some(Session {
        lent: conn.vpn_lent.clone(),
        standings: conn.vpn_standings.clone(),
        offering: conn.vpn_offering.clone(),
        username: conn.username.clone(),
    })
}

/// Makes session `cid`'s exit do as `offer` says. Only who may use it changed: that takes effect
/// on the running one, whose other users keep it.
pub(super) async fn apply<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    offer: &VpnOffer,
) {
    let Some(session) = session(this, cid) else {
        return;
    };
    let _turn = session.lent.turn.lock().await;
    if !offer.enabled {
        return session.lent.end(VpnOfferState::Off).await;
    }
    if let Err(why) = machine::confirms(this, cid) {
        let because = VpnOfferEnd::CannotLend(why);
        return session.lent.end(VpnOfferState::Ended { because }).await;
    }
    let (to, rooms) = rules::offered(&offer.to);
    let goes_on = {
        let mut inner = session.lent.inner.lock();
        let running = inner.running.as_mut();
        let same =
            running.filter(|run| rules::same_exit(&run.offer, offer) && !run.over.is_finished());
        same.map(|run| run.offer = offer.clone()).is_some()
    };
    if goes_on {
        return change(this, cid, &session, to, rooms).await;
    }
    session.lent.end(VpnOfferState::Off).await;
    if let Err(why) = start(this, cid, &session, offer, to, rooms).await {
        let because = VpnOfferEnd::CannotLend(why);
        session.lent.inner.lock().state = VpnOfferState::Ended { because };
    }
}

async fn change<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    session: &Session,
    to: OfferedTo,
    rooms: Vec<String>,
) {
    if let Some(conn) = this.server_connection_map.write().get_mut(&cid) {
        if let Some(mut says) = conn.hellos.says().exit.clone() {
            says.rooms = rooms.clone();
            conn.hellos.set_exit(Some(says));
        }
    }
    // Wakes what keeps the exit to its standings, which tells the peers too.
    let rooms = rooms.into_iter().collect();
    session.standings.offer_to(to, rooms);
    // In force before the window is answered.
    recheck(&session.standings, &session.offering).await;
    let _asked = ask_anew(this, cid);
}

async fn start<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    session: &Session,
    offer: &VpnOffer,
    to: OfferedTo,
    rooms: Vec<String>,
) -> Result<(), VpnCannotLend> {
    // The start-up file's own exit runs for this account.
    if session.offering.host.offer().is_some() {
        return Err(VpnCannotLend::AlreadyShared);
    }
    let pool = rules::pool(&machine::networks()?, machine::random);
    let pool = pool.ok_or(VpnCannotLend::Overlap)?;
    let role = rules::role(offer, pool, session.username.clone());
    let egress = machine::open(this, &role).await?;
    let offered_in = rooms.iter().cloned().collect();
    session.standings.offer_to(to, offered_in);
    settle(&session.standings, &session.offering).await;
    let on = On {
        egress: egress.as_ref(),
        own: Box::new(machine::HomeNetworks),
        audience: Audience::Named,
        rooms,
    };
    let runs = serve(this, cid, &role, on).map_err(|why| {
        log::error!(target: "citadel", "[VPN] {cid}'s line is not lent: {why}");
        VpnCannotLend::Failed
    })?;
    let (stop, stopped) = oneshot::channel();
    let lent = std::sync::Arc::downgrade(&session.lent.inner);
    let (this, offering) = (this.clone(), session.offering.clone());
    let standings = session.standings.clone();
    let mut inner = session.lent.inner.lock();
    let over = crate::rt::spawn(async move {
        let asked = async { stopped.await.unwrap_or(VpnOfferState::Off) };
        let ended = |because| VpnOfferState::Ended { because };
        let state = tokio::select! {
            state = asked => state,
            over = runs => why(cid, over).map_or(VpnOfferState::Off, ended),
            () = machine::slept(&this) => ended(VpnOfferEnd::ComputerSlept),
            () = watch_users(&this, cid, &offering) => VpnOfferState::Off,
        };
        say_exit(&this, cid, None);
        standings.offer_to(OfferedTo::default(), Default::default());
        offering.host.stop().await;
        if by_itself(&lent, state) {
            tell(&this, cid).await;
        }
    });
    inner.state = VpnOfferState::On;
    inner.running = Some(Running {
        offer: offer.clone(),
        stop,
        over,
    });
    Ok(())
}

fn why(cid: u64, over: Over) -> Option<VpnOfferEnd> {
    let ended = match over {
        Over::Session => return None,
        Over::Exit(ended) => ended,
    };
    log::error!(target: "citadel", "[VPN] {cid}'s line is lent no longer: {ended:?}");
    #[cfg(unix)]
    let helper = ended
        .as_ref()
        .ok()
        .and_then(super::lending::helper::why_it_ended);
    #[cfg(not(unix))]
    let helper = None;
    let why = helper.map_or(VpnCannotLend::Failed, rules::reason);
    Some(VpnOfferEnd::CannotLend(why))
}

/// Tells the windows each time who uses the line changed. Runs until it is dropped.
async fn watch_users<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    offering: &Offering,
) {
    let mut told = Vec::new();
    loop {
        tokio::time::sleep(USERS_EVERY).await;
        let now = offering.users();
        if now != told {
            told = now;
            tell(this, cid).await;
        }
    }
}

/// As session `cid` is recorded: a line that was lent is lent again if it still can and may be.
/// One that ended for a reason stays so, but where only the server's version was in the way.
pub(crate) async fn again<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    let because = VpnOfferEnd::CannotLend(VpnCannotLend::WorkspaceTooOld);
    let ended = |lent: Lent| {
        let state = lent.state();
        matches!(state, VpnOfferState::Ended { .. }) && state != VpnOfferState::Ended { because }
    };
    if session(this, cid).is_none_or(|session| ended(session.lent)) {
        return;
    }
    match respond::saved(this, cid).await {
        Ok(offer) if offer.enabled => {
            apply(this, cid, &offer).await;
            tell(this, cid).await;
        }
        Ok(_) => {}
        Err(why) => {
            log::error!(target: "citadel", "[VPN] {cid}'s lending is unreadable, so it is off: {why}")
        }
    }
}

/// The server session `cid` is signed in to is not known to be its workspace's: whom it confirms
/// is nobody's word.
pub(crate) async fn server_doubted<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    let Some(session) = session(this, cid) else {
        return;
    };
    let _turn = session.lent.turn.lock().await;
    if session.lent.inner.lock().running.is_some() {
        let because = VpnOfferEnd::ServerNotKnown;
        session.lent.end(VpnOfferState::Ended { because }).await;
        tell(this, cid).await;
    }
}
