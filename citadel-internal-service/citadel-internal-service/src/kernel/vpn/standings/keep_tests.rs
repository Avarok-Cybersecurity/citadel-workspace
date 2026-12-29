use super::*;
use crate::kernel::vpn::standings::OfferedTo;
use citadel_sdk::vpn::citadel_vpn::{ServerSays, Word, WORD_GOOD_FOR};
use parking_lot::Mutex;

const PEER: u64 = 7;

/// Runs the loop beside a server that answers each question with `answer`, for `lasts`: how long
/// after the start who is served was seen to change.
async fn said_over(
    lasts: Duration,
    answer: impl Fn(&Standings, u64, Duration),
) -> Vec<(Duration, BTreeSet<u64>)> {
    let (standings, offering) = (Standings::default(), Offering::default());
    standings.offer_to(OfferedTo::Workspace, BTreeSet::new());
    let start = Instant::now();
    let ask = || {
        answer(&standings, standings.asking(), start.elapsed());
        true
    };
    let said: Mutex<Vec<(Duration, BTreeSet<u64>)>> = Mutex::default();
    let served = || (standings.standing(PEER) == Some(Standing::Served)).then_some(PEER);
    let say = |_told| {
        let users: BTreeSet<u64> = served().into_iter().collect();
        let mut said = said.lock();
        if said
            .last()
            .map_or(!users.is_empty(), |(_, last)| *last != users)
        {
            said.push((start.elapsed(), users));
        }
    };
    assert!(ask());
    let run = follow_words(&standings, &offering, ask, say);
    let _ = tokio::time::timeout(lasts, run).await;
    said.into_inner()
}

fn yes(standings: &Standings, round: u64) {
    let yes = Word::Yes { in_rooms: false };
    standings.heard(&ServerSays {
        entitled: Default::default(),
        heard: round,
        confirmed: [(PEER, yes)].into(),
    });
}

fn about(said: Duration, want: Duration) -> bool {
    said >= want && said < want + Duration::from_secs(1)
}

/// A server that answers keeps a peer served for as long as it says yes.
#[tokio::test(start_paused = true)]
async fn the_server_is_asked_before_its_word_runs_out() {
    let said = said_over(WORD_GOOD_FOR * 6, |standings, round, _| {
        yes(standings, round)
    })
    .await;
    assert_eq!(said.len(), 1, "{said:?}");
    assert_eq!(said[0].1, [PEER].into());
}

/// The server answers at the start and after five minutes, then never: ten minutes from that
/// last answer nobody is served, though every question since went out.
#[tokio::test(start_paused = true)]
async fn without_the_server_nobody_is_served_ten_minutes_after_its_last_answer() {
    let answers = |standings: &Standings, round, at: Duration| {
        if at <= ASK_AGAIN_EVERY + Duration::from_secs(1) {
            yes(standings, round);
        }
    };
    let said = said_over(WORD_GOOD_FOR * 6, answers).await;
    assert_eq!(said.len(), 2, "{said:?}");
    assert!(said[1].1.is_empty());
    let over = ASK_AGAIN_EVERY + WORD_GOOD_FOR;
    assert!(about(said[1].0, over), "{said:?}");
}
