//! What the account lets its server keep changes while the tunnel runs (docs/plans/vpn/19 §19.4).

use super::fakes::*;
use super::rig::*;
use super::*;
use citadel_internal_service_types::vpn::VpnRecordsChoice;
use citadel_sdk::vpn::citadel_vpn::{Frame, Records, RecordsChoice};
use futures::StreamExt;

/// The next thing the exit hears that is no keep-alive of before.
async fn asked(exit: &mut Far, round: u64) -> RecordsChoice {
    loop {
        let came = tokio::time::timeout(WAIT, exit.came.next()).await;
        match unframe(came.expect("in time").expect("open")) {
            Frame::Ask(ask) if ask.round == round => return ask.records,
            Frame::Ask(_) => {}
            other => panic!("before its ask: {other:?}"),
        }
    }
}

/// Control: keep the first wish in `wishing` -> the exit never hears of the change.
#[tokio::test]
async fn off_reaches_the_exit_before_another_packet_and_the_page_hears_when_it_is_confirmed() {
    let mut r = rig(true);
    let (mut exit, device) = r.connected().await;
    let kept = |records, waiting| Some(Kept { records, waiting });
    r.until("kept", |s| s.kept == kept(Records::Counts, false))
        .await;

    r.records
        .send_modify(|mine| *mine = mine.clone().choose(VpnRecordsChoice::Off));
    r.until("waiting", |s| s.kept == kept(Records::Counts, true))
        .await;
    device.send.unbounded_send(Ok(v4(ME, SITE))).unwrap();
    assert_eq!(asked(&mut exit, 1).await, RecordsChoice::Off);

    let confirmed = Frame::Grant(Grant {
        round: 1,
        ..grant()
    });
    exit.send.unbounded_send(frame(&confirmed)).unwrap();
    r.until("confirmed", |s| s.kept == kept(Records::Counts, false))
        .await;
    assert_eq!(r.status.borrow().state, VpnState::Connected);
}
