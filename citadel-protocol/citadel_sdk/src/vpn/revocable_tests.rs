use super::mem::{sink, source, unframe};
use super::revocable::ExitClients;
use citadel_io::tokio;
use citadel_vpn::{CloseReason, Frame};
use futures::StreamExt;
use std::time::Duration;

type Clients = ExitClients<super::mem::MemSink, &'static str>;

#[tokio::test]
async fn an_ended_client_is_told_why_and_its_source_ends() {
    let clients = Clients::default();
    let (_sends, from_client) = source();
    let (to_client, mut hears) = sink(1200);
    let mut stream = clients.admit(7, "bob", true, from_client, to_client);

    assert!(clients.end(7, CloseReason::NotForYou).await);

    let told = unframe(hears.next().await.expect("a frame"));
    assert_eq!(told, Frame::Close(CloseReason::NotForYou));
    assert!(stream.source.next().await.is_none(), "the source ended");
    assert!(clients.audience().is_empty());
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
    let mut gus = clients.admit(8, "gus", false, gus_source, gus_sink);

    assert_eq!(clients.audience(), vec![(7, "bob")]);
    let open = tokio::time::timeout(Duration::from_millis(100), gus.source.next()).await;
    assert!(open.is_err(), "a client nobody ended stays open");
}

#[tokio::test]
async fn a_new_admission_of_the_same_cid_ends_the_old_stream() {
    let clients = Clients::default();
    let (_old_sends, old_source) = source();
    let (_new_sends, new_source) = source();
    let (old_sink, _) = sink(1200);
    let (new_sink, _) = sink(1200);
    let mut old = clients.admit(7, "bob", true, old_source, old_sink);
    let _new = clients.admit(7, "bob", true, new_source, new_sink);
    assert!(
        old.source.next().await.is_none(),
        "the replaced stream ended"
    );
}
