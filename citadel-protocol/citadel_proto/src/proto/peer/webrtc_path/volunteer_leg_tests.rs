//! Timing a WebRTC route's probes: the round trip a volunteer's directory reads for its leg.

use citadel_io::time::{Duration, Instant};

use super::{timed_cell, ProbeTimes};
use crate::proto::peer::p2p_path::P2pPathCell;

/// A pair with no volunteer link (a browser and a native node, directly) is timed too, while the
/// probed route is the current one; a route that is not current is not.
#[test]
fn a_pair_without_a_volunteer_link_is_timed_on_its_current_route() {
    let cell = P2pPathCell::server_relayed();
    assert!(timed_cell(Some((None, cell.clone(), true))).is_some());
    assert!(timed_cell(Some((None, cell, false))).is_none());
    assert!(timed_cell(None).is_none());
}

#[test]
fn an_answer_is_timed_from_its_own_probe() {
    let start = Instant::now();
    let mut times = ProbeTimes::default();
    times.sent(1, start);
    times.sent(2, start + Duration::from_millis(5));
    let rtt = times.answered(2, start + Duration::from_millis(25));
    assert_eq!(rtt, Some(Duration::from_millis(20)));
}

#[test]
fn an_answer_settles_older_probes_and_is_timed_once() {
    let start = Instant::now();
    let mut times = ProbeTimes::default();
    times.sent(1, start);
    times.sent(2, start);
    assert!(times.answered(2, start).is_some());
    assert_eq!(
        times.answered(1, start),
        None,
        "a late answer to a settled probe"
    );
    assert_eq!(times.answered(2, start), None, "the same answer twice");
}

#[test]
fn an_unknown_answer_is_not_timed() {
    let mut times = ProbeTimes::default();
    times.sent(1, Instant::now());
    assert_eq!(times.answered(9, Instant::now()), None);
}

#[test]
fn only_the_latest_probes_are_kept() {
    let start = Instant::now();
    let mut times = ProbeTimes::default();
    (0..40).for_each(|nonce| times.sent(nonce, start));
    assert_eq!(times.answered(0, start), None, "forgotten long ago");
    assert!(times.answered(39, start).is_some());
}

mod framing {
    use bytes::Bytes;
    use citadel_io::tokio;
    use citadel_io::tokio::sync::mpsc;
    use citadel_types::proto::volunteer::frame::CHANNEL_UDP;
    use citadel_wire::udp_traversal::webrtc::RtcChannel;
    use futures::SinkExt;

    use super::super::frame_for;
    use crate::proto::misc::udp_internal_interface::{
        DatagramCitadelSocket, RtcDatagrams, UdpSplittableTypes,
    };
    use crate::proto::peer::volunteer::link::VolunteerLink;

    /// What `frame_for` makes of a fresh channel's datagrams, given the pair's link: the bytes
    /// the channel carries for one datagram sent, and whether a leg came back.
    async fn one_datagram(link: Option<&VolunteerLink>) -> (Vec<u8>, bool) {
        let (sender, mut sent) = mpsc::channel(4);
        let (_deliver, messages) = mpsc::channel(4);
        let rtc = RtcDatagrams::new(RtcChannel {
            paced: sender.clone(),
            sender,
            messages,
        });
        let (datagrams, leg) = frame_for(link, UdpSplittableTypes::WebRtc(rtc));
        let UdpSplittableTypes::WebRtc(rtc) = datagrams else {
            unreachable!("a WebRTC route stays one")
        };
        let (mut sink, _stream) = rtc.into_split();
        sink.send(Bytes::from_static(&[CHANNEL_UDP, 7]))
            .await
            .unwrap();
        (sent.recv().await.unwrap(), leg.is_some())
    }

    #[tokio::test]
    async fn a_pair_below_the_gate_sends_its_datagrams_byte_for_byte() {
        tokio::task::LocalSet::new()
            .run_until(async {
                let (bytes, leg) = one_datagram(None).await;
                assert_eq!(bytes, [CHANNEL_UDP, 7], "exactly what was sent");
                assert!(!leg, "and no leg for anyone to relay over");
            })
            .await
    }

    #[tokio::test]
    async fn a_pair_at_the_gate_frames_its_datagrams_and_gets_a_leg() {
        tokio::task::LocalSet::new()
            .run_until(async {
                let (link, _ends) = VolunteerLink::new();
                let (bytes, leg) = one_datagram(Some(&link)).await;
                assert_eq!(bytes, [CHANNEL_UDP, CHANNEL_UDP, 7]);
                assert!(leg);
            })
            .await
    }
}
