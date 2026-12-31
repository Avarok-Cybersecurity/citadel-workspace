use citadel_io::tokio;
use futures::FutureExt;

use super::*;

const A_FAST_LINE: Duration = Duration::from_millis(400);
const A_SLOW_LINE: Duration = Duration::from_secs(2);

fn is_asked(ask: &RestartAsk) -> bool {
    ask.asked().now_or_never().is_some()
}

#[tokio::test(start_paused = true)]
async fn silence_asks_for_one_restart_until_the_path_answers_again() {
    let ask = RestartAsk::default();
    assert!(ask.ask(Why::Silent));
    assert!(is_asked(&ask));

    ask.under_way();
    ask.answered();
    assert!(!ask.ask(Why::Silent));
    ask.ended();
    tokio::time::advance(Duration::from_secs(5)).await;
    assert!(
        !ask.ask(Why::Silent),
        "another would undo what this one found"
    );
    assert!(!is_asked(&ask));

    ask.proved();
    assert!(ask.ask(Why::Silent), "a new silence");
}

#[tokio::test(start_paused = true)]
async fn a_network_that_changes_again_is_followed_by_a_restart_of_its_own() {
    let ask = RestartAsk::default();
    assert!(ask.ask(Why::NetworkChanged));
    ask.under_way();
    // The other path of the pair says the same change.
    assert!(!ask.ask(Why::NetworkChanged));
    ask.answered();
    assert!(!is_asked(&ask), "one change, one restart");

    assert!(
        ask.ask(Why::NetworkChanged),
        "it changed while this one ran"
    );
    ask.ended();
    assert!(is_asked(&ask));
}

#[tokio::test(start_paused = true)]
async fn a_path_silent_for_what_its_line_needs_after_a_restart_is_unheard() {
    let ask = RestartAsk::default();
    assert!(
        !ask.unheard(A_FAST_LINE, Behind::Standby),
        "nothing was tried"
    );
    ask.under_way();
    tokio::time::advance(Duration::from_secs(9)).await;
    assert!(
        !ask.unheard(A_FAST_LINE, Behind::Standby),
        "it is still being tried"
    );
    ask.ended();
    tokio::time::advance(Duration::from_millis(1_300)).await;
    assert!(!ask.unheard(A_FAST_LINE, Behind::Standby));
    tokio::time::advance(Duration::from_millis(200)).await;
    assert!(ask.unheard(A_FAST_LINE, Behind::Standby));
    assert!(!ask.unheard(A_SLOW_LINE, Behind::Standby));
    ask.proved();
    assert!(!ask.unheard(A_FAST_LINE, Behind::Standby), "it answered");
}

/// Two pages, both off their VPN (call lab 52683325684): the restart was over at 0 ms, ICE went to
/// a direct pair at 1330 ms, and the path was let go at 1530 ms, before anything could be heard.
#[tokio::test(start_paused = true)]
async fn a_path_ice_has_just_found_is_given_the_time_to_be_heard() {
    let ask = RestartAsk::default();
    ask.under_way();
    ask.ended();
    let ms = |ms| tokio::time::advance(Duration::from_millis(ms));
    ms(1_330).await;
    ask.found();
    ms(200).await;
    assert!(
        !ask.unheard(A_FAST_LINE, Behind::Standby),
        "ICE is back for 200 ms"
    );
    ms(499).await;
    assert!(!ask.unheard(A_FAST_LINE, Behind::Standby));
    ms(1).await;
    assert!(
        ask.unheard(A_FAST_LINE, Behind::Standby),
        "ICE is back and the peer is not"
    );
}

#[tokio::test(start_paused = true)]
async fn a_dead_path_is_held_no_longer_however_often_ice_finds_one() {
    let ask = RestartAsk::default();
    ask.under_way();
    ask.ended();
    // The last moment at which it is not let go yet.
    tokio::time::advance(settles(A_FAST_LINE) - Duration::from_millis(1)).await;
    let mut held = Duration::ZERO;
    while !ask.unheard(A_FAST_LINE, Behind::Standby) {
        ask.found();
        tokio::time::advance(Duration::from_millis(10)).await;
        held += Duration::from_millis(10);
        assert!(held <= HEARD_WITHIN, "held for {held:?}");
    }
    // One found early costs nothing, and without one it is as it was.
    for found_at in [Some(100), None] {
        let ask = RestartAsk::default();
        ask.under_way();
        ask.ended();
        tokio::time::advance(Duration::from_millis(100)).await;
        found_at.inspect(|_| ask.found());
        tokio::time::advance(settles(A_FAST_LINE) - Duration::from_millis(100)).await;
        assert!(ask.unheard(A_FAST_LINE, Behind::Standby), "{found_at:?}");
    }
}

#[tokio::test(start_paused = true)]
async fn the_next_silence_has_a_wait_of_its_own() {
    let ask = RestartAsk::default();
    for _ in 0..2 {
        ask.under_way();
        ask.ended();
        tokio::time::advance(Duration::from_millis(1_330)).await;
        ask.found();
        tokio::time::advance(Duration::from_millis(200)).await;
        assert!(!ask.unheard(A_FAST_LINE, Behind::Standby));
        ask.proved();
    }
}

#[tokio::test(start_paused = true)]
async fn a_lost_path_fell_short_only_if_its_restart_was_not_heard_from() {
    let ask = RestartAsk::default();
    assert!(!ask.fell_short(), "it was never looked for again");
    ask.under_way();
    ask.proved();
    ask.ended();
    assert!(ask.fell_short());
    assert!(!ask.fell_short(), "told once");
    ask.under_way();
    ask.ended();
    ask.proved();
    assert!(!ask.fell_short());
}
