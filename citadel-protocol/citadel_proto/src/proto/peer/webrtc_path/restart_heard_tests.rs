//! When a path that was looked for again is let go, in the times of calls whose network changed: the
//! path is looked at ten times a second, as its keeper does under a call.

use citadel_io::tokio;

use super::*;

/// What the answers of the calls' lines take at the most.
const PATIENCE: Duration = Duration::from_millis(400);
/// In ms.
const LOOKS_EVERY: u64 = 100;

/// What happens to a path, in ms after its restart ended.
#[derive(Clone, Copy, Default)]
struct Path {
    found: Option<u64>,
    /// A standby takes over then, and is what is looked at from there on.
    taken_over: Option<u64>,
    /// The peer is heard on it.
    heard: Option<u64>,
}

/// When the path is let go, in ms after its restart ended; `None` when the peer is heard first.
async fn let_go(path: Path, behind: Behind) -> Option<u64> {
    let ask = RestartAsk::default();
    ask.under_way();
    ask.ended();
    let first = path.taken_over.unwrap_or(0);
    for ms in 0..10_000 {
        if path.found == Some(ms) {
            ask.found();
        }
        if path.taken_over == Some(ms) {
            ask.taken_over();
        }
        if path.heard == Some(ms) {
            ask.proved();
            return None;
        }
        let looks = ms >= first && (ms - first).is_multiple_of(LOOKS_EVERY);
        if looks && ask.unheard(PATIENCE, behind) {
            return Some(ms);
        }
        tokio::time::advance(Duration::from_millis(1)).await;
    }
    panic!("held for ever");
}

/// Two pages off their VPNs (call lab 52904724835): this end's pair came at 67 ms, the peer's 865 ms
/// after it, and the path was let go at 1.4 s. In 29 of 41 like calls the peer was heard within
/// 635 ms of its own pair.
#[tokio::test(start_paused = true)]
async fn a_pair_the_peer_goes_over_to_later_is_waited_for() {
    let path = Path {
        found: Some(67),
        heard: Some(67 + 865 + 635),
        ..Path::default()
    };
    assert_eq!(let_go(path, Behind::Nothing).await, None);
}

/// A page off its VPN and an installed app (17 calls of 18): the app sent again and was answered 810
/// to 940 ms after the page's pair, and the page let the path go within 107 ms of that.
#[tokio::test(start_paused = true)]
async fn what_is_sent_again_once_a_second_is_waited_for() {
    for sent_again in [810, 940] {
        let path = Path {
            found: Some(600),
            heard: Some(600 + sent_again + 120),
            ..Path::default()
        };
        assert_eq!(let_go(path, Behind::Nothing).await, None, "{sent_again}");
    }
}

/// Two pages on their VPNs: the standby took over as the path was let go, the peer's sound came over
/// it within 93 ms, and it was let go after 80 ms, by the restart of the path before it.
#[tokio::test(start_paused = true)]
async fn a_standby_that_took_over_is_heard_out() {
    let path = Path {
        taken_over: Some(1_400),
        heard: Some(1_400 + 200),
        ..Path::default()
    };
    for behind in [Behind::Nothing, Behind::Standby] {
        assert_eq!(let_go(path, behind).await, None, "{behind:?}");
    }
}

/// What a path costs that nobody is ever heard on. One that found no pair, or that has a standby
/// behind it, is left as soon as it ever was.
#[tokio::test(start_paused = true)]
async fn a_dead_path_is_left_in_time() {
    let dead = |found, taken_over| Path {
        found,
        taken_over,
        heard: None,
    };
    for (path, behind, within) in [
        (dead(None, None), Behind::Nothing, 1_400),
        (dead(None, None), Behind::Standby, 1_400),
        (dead(Some(67), None), Behind::Standby, 1_400),
        (dead(Some(1_330), None), Behind::Standby, 2_100),
        (dead(Some(67), None), Behind::Nothing, 1_600),
        (dead(Some(1_330), None), Behind::Nothing, 2_900),
        (dead(None, Some(1_400)), Behind::Nothing, 2_100),
    ] {
        let left = let_go(path, behind).await;
        assert_eq!(left, Some(within), "{:?} {:?}", path.found, behind);
    }
}
