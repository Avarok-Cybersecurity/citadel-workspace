//! Keeps a running exit to the workspace server's words: each peer it knows is set to how it
//! stands as a word arrives and as one runs out, the peers are told whether the exit is theirs to
//! use, and the server is asked for its words again before they run out.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::{Standing, ASK_AGAIN_EVERY};
use std::collections::BTreeSet;
use std::time::Duration;
use tokio::time::Instant;

use super::{ask_anew, At, Standings};
use crate::kernel::negotiation::ExitSays;
use crate::kernel::vpn::offering::Offering;
use crate::kernel::CitadelWorkspaceService;

/// How often the peers are checked though nothing was heard: a computer that slept through a
/// word's end finds out when it wakes.
const LOOK_EVERY: Duration = Duration::from_secs(10);

/// Runs beside session `me`'s exit, until the session is gone or it is dropped.
pub(crate) async fn keep<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    standings: &Standings,
    offering: &Offering,
) {
    let ask = || ask_anew(this, me);
    let say = |users| say_users(this, me, users);
    follow_words(standings, offering, ask, say).await;
}

/// `ask` asks the server anew, false once there is none to ask; `say` says who may use the exit.
async fn follow_words(
    standings: &Standings,
    offering: &Offering,
    ask: impl Fn() -> bool,
    say: impl Fn(BTreeSet<u64>),
) {
    let mut changed = standings.changed.subscribe();
    let start = Instant::now() + ASK_AGAIN_EVERY;
    let mut asks = tokio::time::interval_at(start, ASK_AGAIN_EVERY);
    loop {
        let runs_out = standings.confirmed.lock().next_to_run_out(At::now());
        let look = runs_out.unwrap_or(LOOK_EVERY).min(LOOK_EVERY);
        tokio::select! {
            _ = changed.changed() => {}
            () = tokio::time::sleep(look) => {}
            _ = asks.tick() => {
                if !ask() {
                    return;
                }
            }
        }
        recheck(standings, offering).await;
        say(standings.told());
    }
}

/// Sets every peer the exit knows to how it stands. One whose first word may still come is left
/// as it is, but for a refusal: it was of an earlier word, and who hears it asks no more.
pub(crate) async fn recheck(standings: &Standings, offering: &Offering) {
    let _one_at_a_time = standings.setting.lock().await;
    let known = offering.host.known().into_iter();
    let standings: Vec<(u64, Standing)> = known
        .filter_map(|(peer, (), was)| {
            let now = standings.standing(peer);
            let passing = (was == Standing::NotForYou).then_some(Standing::CouldNotCheck);
            Some((peer, now.or(passing)?))
        })
        .collect();
    offering.host.set(standings).await;
}

/// Sets every peer the exit knows to how it stands before the exit starts: one that has no word
/// yet is not served on what it was told in an earlier run.
pub(crate) async fn settle(standings: &Standings, offering: &Offering) {
    let _one_at_a_time = standings.setting.lock().await;
    let known = offering.host.known().into_iter();
    let now = |peer| standings.standing(peer).unwrap_or(Standing::CouldNotCheck);
    let standings: Vec<(u64, Standing)> = known.map(|(peer, (), _)| (peer, now(peer))).collect();
    offering.host.set(standings).await;
}

/// Says the running exit to exactly `users`, and to each connected peer where it is everybody's.
fn say_users<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    users: BTreeSet<u64>,
) {
    let mut sessions = this.server_connection_map.write();
    let Some(conn) = sessions.get_mut(&me) else {
        return;
    };
    let connected: Vec<u64> = conn.hellos.peers_heard().map(|(peer, _)| peer).collect();
    let mut users = users;
    users.extend(conn.vpn_standings.told_of(connected));
    let news = conn.hellos.says().exit.clone();
    if let Some(exit) = news.filter(|exit| exit.users != users) {
        conn.hellos.set_exit(Some(ExitSays { users, ..exit }));
    }
}

#[cfg(test)]
#[path = "keep_tests.rs"]
mod tests;
