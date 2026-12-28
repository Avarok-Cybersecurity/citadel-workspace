use super::*;

const TAKEN: HealStep = HealStep::Refused {
    reason: ReattachRefusal::UnknownEpoch,
};

#[test]
fn only_a_refusal_that_shows_another_session_leaves_the_account_to_it() {
    use ReattachRefusal::*;
    for reason in [UnknownEpoch, ProofInvalid] {
        let taken = TakenOver::default();
        taken.step(&HealStep::Refused { reason });
        assert!(taken.state() == State::Taken, "{reason:?}");
    }
    for reason in [
        NotHeld,
        GraceExpired,
        StaleAttempt,
        JournalOverflow,
        RekeyAbandoned,
        OutsideWindow,
        SchemeMismatch,
        TheftSuspected,
        RateLimited,
    ] {
        let ours = TakenOver::default();
        ours.step(&HealStep::Refused { reason });
        assert!(ours.state() != State::Taken, "{reason:?}");
    }
}

#[test]
fn one_handed_back_before_the_refusal_is_heard_waits_for_nothing() {
    let session = TakenOver::default();
    session.handed_back();
    session.step(&TAKEN);
    assert!(session.state() != State::Taken);
    // Once it is up again the next hang is judged afresh.
    session.settled();
    session.step(&TAKEN);
    assert!(session.state() == State::Taken);
}

#[tokio::test]
async fn the_wait_ends_when_the_page_hands_it_back() {
    let session = TakenOver::default();
    session.step(&TAKEN);
    let hands = async {
        tokio::task::yield_now().await;
        session.handed_back();
    };
    let waited = async { tokio::join!(session.until_handed_back(), hands) };
    let done = tokio::time::timeout(std::time::Duration::from_secs(5), waited).await;
    assert!(done.is_ok());
}
