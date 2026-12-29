use super::*;

#[test]
fn a_seat_is_asked_for_again_at_80_percent_of_its_tokens_life() {
    assert_eq!(renew_at(1_000, 1_600, 1_480), 1_480);
    assert_eq!(renew_at(1_000, 1_600, 1_590), 1_480);
    assert_eq!(renew_at(1_000, 1_600, 1_200), 1_200, "never after renew_by");
    assert_eq!(renew_at(1_000, 900, 950), 1_000, "never before the grant");
}

#[test]
fn each_close_code_has_its_meaning() {
    use edge_close_code::*;
    let ended = |code: u32| SeatEnded::from_close_code(Some(code.into()));
    assert_eq!(ended(REPLACED), SeatEnded::Replaced);
    assert_eq!(ended(ALONE), SeatEnded::Alone);
    assert_eq!(ended(IDLE), SeatEnded::Idle);
    assert_eq!(ended(LIFETIME), SeatEnded::Lifetime);
    assert_eq!(ended(0), SeatEnded::Other);
    assert_eq!(SeatEnded::from_close_code(None), SeatEnded::Other);
    assert_eq!(
        SeatEnded::from_close_code(Some(u64::from(u32::MAX) + 1 + 0x5001)),
        SeatEnded::Other
    );
}

#[test]
fn each_ending_leads_to_its_step() {
    assert_eq!(SeatEnded::Replaced.next_step(true), SeatStep::Nothing);
    assert_eq!(SeatEnded::Replaced.next_step(false), SeatStep::GiveUp);
    assert_eq!(SeatEnded::Lifetime.next_step(false), SeatStep::RenewNow);
    for ended in [SeatEnded::Alone, SeatEnded::Idle, SeatEnded::Other] {
        assert_eq!(ended.next_step(false), SeatStep::GiveUp, "{ended:?}");
        assert_eq!(ended.next_step(true), SeatStep::GiveUp, "{ended:?}");
    }
}
