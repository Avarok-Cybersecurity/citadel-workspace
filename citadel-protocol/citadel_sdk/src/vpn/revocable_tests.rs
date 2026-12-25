use super::mem::{sink, source, unframe, v4};
use super::revocable::ExitClients;
use citadel_io::tokio;
use citadel_vpn::{CloseReason, Frame};
use futures::StreamExt;
use std::time::Duration;

type Clients = ExitClients<super::mem::Source, super::mem::MemSink, &'static str>;

const SITE: [u8; 4] = [93, 184, 216, 34];
const ME: [u8; 4] = [10, 77, 0, 5];

async fn stays_open<S: futures::Stream + Unpin>(stream: &mut S) -> bool {
    tokio::time::timeout(Duration::from_millis(100), stream.next())
        .await
        .is_err()
}

async fn ends<S: futures::Stream + Unpin>(stream: &mut S) -> bool {
    matches!(
        tokio::time::timeout(Duration::from_secs(1), stream.next()).await,
        Ok(None)
    )
}

#[tokio::test]
async fn an_ended_client_is_told_why_and_its_source_ends() {
    let clients = Clients::default();
    let (_sends, from_client) = source();
    let (to_client, mut hears) = sink(1200);
    let (mut stream, _kept) = clients.admit(7, "bob", true, from_client, to_client);

    assert!(clients.end(7, CloseReason::NotForYou).await);

    let told = unframe(hears.next().await.expect("a frame"));
    assert_eq!(told, Frame::Close(CloseReason::NotForYou));
    assert!(ends(&mut stream.source).await, "the source ended");
    assert!(clients.audience().is_empty());
    assert_eq!(
        clients.outside(),
        vec![(7, "bob")],
        "the connection stays known"
    );
    assert!(!clients.end(7, CloseReason::NotForYou).await, "ended once");
}

#[tokio::test]
async fn only_audience_members_are_rechecked_and_the_rest_stay_open() {
    let clients = Clients::default();
    let (_bob_sends, bob_source) = source();
    let (_gus_sends, gus_source) = source();
    let (bob_sink, _bob_hears) = sink(1200);
    let (gus_sink, _gus_hears) = sink(1200);
    let _bob = clients.admit(7, "bob", true, bob_source, bob_sink);
    let (mut gus, _gus_kept) = clients.admit(8, "gus", false, gus_source, gus_sink);

    assert_eq!(clients.audience(), vec![(7, "bob")]);
    assert_eq!(clients.outside(), vec![(8, "gus")]);
    assert!(
        stays_open(&mut gus.source).await,
        "a client nobody ended stays open"
    );
}

/// A member who may use VPN again joins again from the same ends: the packets it sends after
/// arrive on the new join, in the audience, and the join before it reads nothing more.
#[tokio::test]
async fn a_readmitted_client_reads_on_from_the_same_ends() {
    let clients = Clients::default();
    let (sends, from_client) = source();
    let (to_client, _hears) = sink(1200);
    let (mut refused, _kept) = clients.admit(8, "gus", false, from_client, to_client);

    let mut joined = clients.readmit(8).expect("outside the audience");
    assert!(joined.in_audience);
    assert!(ends(&mut refused.source).await, "the refused join ended");
    assert!(clients.readmit(8).is_none(), "in already");
    assert_eq!(clients.audience(), vec![(8, "gus")]);

    let packet = v4(ME, SITE, 60);
    sends.unbounded_send(Ok(packet.clone())).unwrap();
    let read = joined
        .source
        .next()
        .await
        .expect("a packet")
        .expect("not an error");
    assert_eq!(read.0, packet.0);
}

#[tokio::test]
async fn an_ended_client_gained_again_is_readmitted() {
    let clients = Clients::default();
    let (_sends, from_client) = source();
    let (to_client, _hears) = sink(1200);
    let _first = clients.admit(7, "bob", true, from_client, to_client);
    assert!(clients.end(7, CloseReason::NotForYou).await);
    let mut again = clients.readmit(7).expect("ended, so outside");
    assert!(stays_open(&mut again.source).await);
}

#[tokio::test]
async fn a_connection_that_went_is_forgotten_but_not_its_successor() {
    let clients = Clients::default();
    let (_old_sends, old_source) = source();
    let (_new_sends, new_source) = source();
    let (old_sink, _) = sink(1200);
    let (new_sink, _) = sink(1200);
    let (mut old, old_kept) = clients.admit(7, "bob", true, old_source, old_sink);
    let (mut new, new_kept) = clients.admit(7, "bob", true, new_source, new_sink);
    assert!(ends(&mut old.source).await, "the replaced join ended");

    drop(old_kept);
    assert_eq!(
        clients.audience(),
        vec![(7, "bob")],
        "the newer admission stays"
    );
    assert!(stays_open(&mut new.source).await);
    drop(new_kept);
    assert!(clients.audience().is_empty());
    assert!(
        ends(&mut new.source).await,
        "a forgotten connection's join ends"
    );
}
