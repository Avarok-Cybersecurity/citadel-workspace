use citadel_io::tokio;
use futures::FutureExt;

use super::*;

fn is_asked(ask: &RestartAsk) -> bool {
    ask.asked().now_or_never().is_some()
}

#[tokio::test(start_paused = true)]
async fn silence_asks_for_no_restart_while_one_is_under_way_or_has_just_ended() {
    let ask = RestartAsk::default();
    assert!(ask.ask(Why::Silent));
    assert!(is_asked(&ask));

    ask.under_way();
    ask.answered();
    assert!(!ask.ask(Why::Silent));
    ask.ended();
    tokio::time::advance(SETTLES / 2).await;
    assert!(!ask.ask(Why::Silent));
    assert!(!is_asked(&ask));

    tokio::time::advance(SETTLES / 2).await;
    assert!(ask.ask(Why::Silent), "it came to nothing");
    assert!(is_asked(&ask));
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
async fn a_path_that_answered_since_and_falls_silent_is_looked_for_at_once() {
    let ask = RestartAsk::default();
    ask.under_way();
    ask.proved();
    assert!(!ask.ask(Why::Silent), "an answer over the path being left");
    ask.ended();
    ask.proved();
    assert!(ask.ask(Why::Silent));
}
