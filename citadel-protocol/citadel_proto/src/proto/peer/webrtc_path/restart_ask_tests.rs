use citadel_io::tokio;
use futures::FutureExt;

use super::*;

const A_FAST_LINE: Duration = Duration::from_millis(400);
/// What an end takes to go over to what a restart found.
const SETTLES: Duration = Duration::from_secs(1);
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
    assert!(!ask.unheard(SETTLES, A_FAST_LINE), "nothing was tried");
    ask.under_way();
    tokio::time::advance(Duration::from_secs(9)).await;
    assert!(
        !ask.unheard(SETTLES, A_FAST_LINE),
        "it is still being tried"
    );
    ask.ended();
    tokio::time::advance(Duration::from_millis(1_300)).await;
    assert!(!ask.unheard(SETTLES, A_FAST_LINE));
    tokio::time::advance(Duration::from_millis(200)).await;
    assert!(ask.unheard(SETTLES, A_FAST_LINE));
    assert!(!ask.unheard(2 * SETTLES, A_FAST_LINE), "a slower end");
    assert!(!ask.unheard(SETTLES, A_SLOW_LINE));
    ask.proved();
    assert!(!ask.unheard(SETTLES, A_FAST_LINE), "it answered");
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
