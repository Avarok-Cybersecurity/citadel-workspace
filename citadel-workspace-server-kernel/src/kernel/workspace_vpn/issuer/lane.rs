//! One connection's negotiation lane, from its opening until it ends: what its `Hello`s say is
//! recorded, and what follows from it is sent.

use super::tell::{say, tell_soon, Why};
use super::*;
use citadel_io::time::Instant;
use citadel_sdk::prelude::PeerChannel;
use citadel_sdk::vpn::citadel_vpn::WORD_GOOD_FOR;
use std::time::Duration;

/// The least time between two `Hello`s of one connection being acted on. Those that come
/// meanwhile are one: the last.
const HEARD_EVERY: Duration = Duration::from_millis(100);

/// Opens `channel`'s lane for the member `whose` it is before the channel is split, and watches
/// the member's `Hello`s until the link ends. A channel with no lane (an agent from before it)
/// is left alone: that member says no role.
pub async fn open_lane<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    channel: &mut PeerChannel<R>,
    whose: Whose,
) {
    if kernel.vpn_advertiser().state.lock().list.is_none() {
        issue_logged(kernel).await;
    }
    let hello = answer::hello_to(kernel, &whose.user_id, None).await;
    let lane = match channel.open_negotiation(hello) {
        Ok(lane) => lane,
        Err(why) => {
            debug!(target: "citadel", "[WorkspaceVpn] {}: no negotiation lane ({why})", whose.user_id);
            return;
        }
    };
    debug!(target: "citadel", "[WorkspaceVpn] {}: negotiation lane open", whose.user_id);
    let link = joined(kernel, whose, Arc::new(lane.clone()));
    start_reissuing(kernel);
    if refresh_due(kernel) {
        issue_soon(kernel);
    }
    let kernel = kernel.clone();
    drop(crate::platform::spawn(async move {
        let mut seen = 0;
        while let Ok((count, hello)) = lane.peer_hello_after(seen).await {
            seen = count;
            heard(&kernel, link, &hello).await;
            crate::platform::sleep(HEARD_EVERY).await;
        }
        ended(&kernel, link).await;
    }));
}

/// A connection joins, to be sent the server's `Hello`s on `lane`.
pub fn joined<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    whose: Whose,
    lane: Arc<dyn HelloLane>,
) -> LinkId {
    let mut state = kernel.vpn_advertiser().state.lock();
    let link = state.live.opened(whose.cid, &whose.user_id);
    state.confirmations.opened(link, whose.clone());
    let lane = Lane {
        whose,
        lane,
        told: Default::default(),
    };
    drop(state.lanes.insert(link, lane));
    link
}

/// Connection `link` said `hello`. One that speaks to the server is answered first, the same
/// whatever it asked, and only then is any computer it named looked up.
pub async fn heard<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    link: LinkId,
    hello: &Hello,
) {
    let says = MemberSays::from_hello(hello);
    let spoke = says.account.is_some();
    let (changed, news) = {
        let mut state = kernel.vpn_advertiser().state.lock();
        let Some(cid) = state.lanes.get(&link).map(|lane| lane.whose.cid) else {
            return;
        };
        debug!(target: "citadel", "[WorkspaceVpn] {cid} says {:?}, offer: {}", says.roles, says.offer.is_some());
        let offers = says.offer.is_some();
        let account = says.account.as_ref();
        let news = state
            .confirmations
            .heard(link, account, offers, Instant::now());
        (state.live.heard(cid, link, says), news)
    };
    if spoke {
        say(kernel, link, Why::News).await;
    }
    tell_soon(kernel, news);
    if changed || refresh_due(kernel) {
        issue_soon(kernel);
    }
}

/// Connection `link` ended. What it asked for is kept a while for an agent that comes back,
/// unless its account is no more.
pub async fn ended<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    link: LinkId,
) {
    let (went_offline, kept, cid) = {
        let mut state = kernel.vpn_advertiser().state.lock();
        let Some(lane) = state.lanes.remove(&link) else {
            return;
        };
        let cid = lane.whose.cid;
        let kept = state.confirmations.ended(link, Instant::now());
        (state.live.ended(cid, link), kept, cid)
    };
    if went_offline {
        issue_soon(kernel);
    }
    if !kept {
        return;
    }
    if account_is_gone(kernel, cid).await {
        let news = {
            let mut state = kernel.vpn_advertiser().state.lock();
            let gone = |other: &Whose| other.cid == cid;
            state
                .confirmations
                .end_where(|other| gone(&other.whose), Instant::now())
        };
        return tell_soon(kernel, news);
    }
    let kernel = kernel.clone();
    drop(crate::platform::spawn(async move {
        crate::platform::sleep(WORD_GOOD_FOR).await;
        let lapsed = {
            let mut state = kernel.vpn_advertiser().state.lock();
            state.confirmations.lapse(Instant::now())
        };
        tell_soon(&kernel, lapsed);
    }));
}

/// Whether this server holds account `cid` no more. One that cannot be read is taken to be there.
async fn account_is_gone<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    cid: u64,
) -> bool {
    let remote = kernel.node_remote.read().clone();
    let Some(remote) = remote else {
        return false;
    };
    let named = remote.account_manager().get_username_by_cid(cid).await;
    matches!(named, Ok(None))
}
