use super::mem::{framed, sink, source, unframe, v4};
use super::{open, read, Ended};
use citadel_io::tokio;
use citadel_types::proto::vpn::VpnPathRefusal;
use citadel_types::proto::PathKind;
use citadel_vpn::{CloseReason, Frame, Grant, Want, VPN_MTU};
use futures::StreamExt;

fn grant() -> Grant {
    Grant {
        v4: Some(("10.77.0.2".parse().unwrap(), 16)),
        v6: None,
        resolvers: vec!["9.9.9.9".parse().unwrap()],
        routes: vec![],
        mtu: VPN_MTU,
    }
}

const ME: [u8; 4] = [10, 77, 0, 2];
const SITE: [u8; 4] = [93, 184, 216, 34];

#[tokio::test]
async fn open_asks_until_the_exit_grants() {
    let (to_client, from_exit) = source();
    let (to_exit, mut asked) = sink(1200);
    let opened =
        tokio::spawn(async move { open(&mut (from_exit, to_exit), Want::Everything).await });
    assert_eq!(
        unframe(asked.next().await.unwrap()),
        Frame::Ask(Want::Everything)
    );
    assert_eq!(
        unframe(asked.next().await.unwrap()),
        Frame::Ask(Want::Everything),
        "asked again"
    );
    to_client
        .unbounded_send(framed(&Frame::Grant(grant())))
        .unwrap();
    assert_eq!(opened.await.unwrap().unwrap(), grant());
}

#[tokio::test]
async fn read_carries_both_ways_splits_to_the_budget_and_drops_spoofing() {
    let (os_in, os_source) = source();
    let (os_sink, mut to_os) = sink(usize::MAX);
    let (from_exit_tx, from_exit) = source();
    let (to_exit, mut sent) = sink(1200);
    let run = tokio::spawn(read(
        (os_source, os_sink),
        (from_exit, to_exit),
        Want::Everything,
        grant(),
    ));

    os_in
        .unbounded_send(Ok(v4([10, 77, 0, 9], SITE, 100)))
        .unwrap();
    os_in.unbounded_send(Ok(v4(ME, SITE, 100))).unwrap();
    let small = unframe(sent.next().await.unwrap());
    assert_eq!(
        small,
        Frame::Packet(v4(ME, SITE, 100).0.freeze()),
        "the spoofed one never left"
    );

    os_in.unbounded_send(Ok(v4(ME, SITE, 1280))).unwrap();
    let parts: Vec<Frame> = vec![
        unframe(sent.next().await.unwrap()),
        unframe(sent.next().await.unwrap()),
    ];
    assert!(parts.iter().all(|f| matches!(f, Frame::Fragment { .. })));
    for part in parts {
        from_exit_tx.unbounded_send(framed(&part)).unwrap();
    }
    assert_eq!(
        to_os.next().await.unwrap(),
        v4(ME, SITE, 1280),
        "reassembled"
    );

    from_exit_tx
        .unbounded_send(framed(&Frame::Close(CloseReason::Stopped)))
        .unwrap();
    assert!(matches!(
        run.await.unwrap(),
        Ended::Closed(CloseReason::Stopped)
    ));
}

#[tokio::test]
async fn a_path_too_narrow_tells_the_exit_and_ends() {
    let (os_in, os_source) = source();
    let (os_sink, _to_os) = sink(usize::MAX);
    let (_from_exit_tx, from_exit) = source();
    let (to_exit, mut sent) = sink(300);
    let run = tokio::spawn(read(
        (os_source, os_sink),
        (from_exit, to_exit),
        Want::Everything,
        grant(),
    ));
    os_in.unbounded_send(Ok(v4(ME, SITE, 1280))).unwrap();
    assert_eq!(
        unframe(sent.next().await.unwrap()),
        Frame::Close(CloseReason::PathTooNarrow)
    );
    assert!(matches!(
        run.await.unwrap(),
        Ended::PathTooNarrow {
            budget: 300,
            packet: 1280
        }
    ));
}

/// Long against a refusal, which is decided before the first send.
const REFUSED_AT_ONCE: std::time::Duration = std::time::Duration::from_secs(5);

/// 08 §8.3: a path that may not carry VPN traffic ends the pipeline with its reason before
/// anything is sent; a refusal, not a lost connection, so the caller does not retry it.
#[tokio::test]
async fn a_path_that_refuses_vpn_ends_open_and_read_with_its_reason() {
    let refusal = VpnPathRefusal::RelayNotAllowed {
        path: PathKind::Turn,
    };
    let (_exit_tx, from_exit) = source();
    let (mut to_exit, mut sent) = sink(1200);
    to_exit.budget = Err(refusal);
    // Bounded: a path nobody checked would keep asking; a refusal is decided before any send.
    let mut citadel = (from_exit, to_exit);
    let opening = open(&mut citadel, Want::Everything);
    let opened = tokio::time::timeout(REFUSED_AT_ONCE, opening).await;
    let opened = opened.expect("refused at once");
    assert!(matches!(opened, Err(Ended::PathRefused(r)) if r == refusal));
    assert!(sent.try_recv().is_err(), "nothing was sent");

    // Per packet: the next packet read off the device meets the refusal.
    let (os_in, os_source) = source();
    let (os_sink, _to_os) = sink(usize::MAX);
    let (_exit_tx, from_exit) = source();
    let (mut to_exit, _sent) = sink(1200);
    to_exit.budget = Err(refusal);
    os_in.unbounded_send(Ok(v4(ME, SITE, 100))).unwrap();
    let reading = read(
        (os_source, os_sink),
        (from_exit, to_exit),
        Want::Everything,
        grant(),
    );
    let ended = tokio::time::timeout(REFUSED_AT_ONCE, reading).await;
    let ended = ended.expect("refused at once");
    assert!(matches!(ended, Ended::PathRefused(r) if r == refusal));
}
