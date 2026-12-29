use citadel_io::tokio;
use futures::FutureExt;

use super::*;

const A_FAST_LINE: Duration = Duration::from_millis(400);
const A_SLOW_LINE: Duration = Duration::from_secs(2);
const SILENT: Why = Why::Silent {
    patience: A_FAST_LINE,
};

fn is_asked(ask: &RestartAsk) -> bool {
    ask.asked().now_or_never().is_some()
}

#[tokio::test(start_paused = true)]
async fn silence_asks_for_no_restart_while_one_is_under_way_or_has_just_ended() {
    let ask = RestartAsk::default();
    assert!(ask.ask(SILENT));
    assert!(is_asked(&ask));

    ask.under_way();
    ask.answered();
    assert!(!ask.ask(SILENT));
    ask.ended();
    tokio::time::advance(settles(A_FAST_LINE) / 2).await;
    assert!(!ask.ask(SILENT));
    assert!(!is_asked(&ask));

    tokio::time::advance(settles(A_FAST_LINE) / 2).await;
    assert!(ask.ask(SILENT), "it came to nothing");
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
    assert!(!ask.ask(SILENT), "an answer over the path being left");
    ask.ended();
    ask.proved();
    assert!(ask.ask(SILENT));
}

#[tokio::test(start_paused = true)]
async fn a_restart_is_given_as_long_to_be_heard_from_as_the_line_needs() {
    let ask = RestartAsk::default();
    ask.under_way();
    ask.ended();
    tokio::time::advance(Duration::from_millis(1_500)).await;
    assert!(!ask.ask(Why::Silent {
        patience: A_SLOW_LINE
    }));
    assert!(ask.ask(SILENT));

    ask.answered();
    ask.under_way();
    ask.ended();
    tokio::time::advance(Duration::from_secs(3)).await;
    assert!(ask.ask(Why::Silent {
        patience: A_SLOW_LINE
    }));
}
