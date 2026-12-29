use super::mem::{sink, source, unframe, v4, Stuck};
use super::revocable::ExitClients;
use citadel_io::tokio;
use citadel_vpn::Standing::{NotForYou, Served};
use citadel_vpn::{CloseReason, Frame};
use futures::channel::mpsc::{unbounded, UnboundedReceiver};
use futures::StreamExt;
use std::time::Duration;

type Clients = ExitClients<super::mem::Source, super::mem::MemSink, &'static str>;

/// Where joins go, and the joins that went.
fn joins<T>() -> (impl Fn(T), UnboundedReceiver<T>) {
    let (to, joins) = unbounded();
    (move |join| to.unbounded_send(join).unwrap(), joins)
}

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
async fn a_client_refused_from_now_on_is_told_why_and_its_join_ends() {
    let clients = Clients::default();
    let (to, mut joined) = joins();
    let (_sends, from_client) = source();
    let (to_client, mut hears) = sink(1200);
    let _kept = clients.admit(7, "bob", Served, (from_client, to_client), &to);
    let mut stream = joined.try_recv().unwrap();

    clients.change(7, NotForYou, &to).await;

    let refused = joined.try_recv().expect("joined refused");
    assert_eq!(refused.standing, NotForYou);
    let told = unframe(hears.next().await.expect("a frame"));
    assert_eq!(told, Frame::Close(CloseReason::NotForYou));
    assert!(ends(&mut stream.source).await, "the source ended");
    assert_eq!(clients.known(), vec![(7, "bob", NotForYou)]);
    clients.change(7, NotForYou, &to).await;
    assert!(joined.try_recv().is_err(), "ended once");
}

/// A client whose connection takes nothing: what it is told waits, its stream does not, and a
/// change after that one is the last that joins it.
#[tokio::test]
async fn a_client_that_cannot_be_told_ends_at_once_and_stands_as_last_changed() {
    let clients = ExitClients::default();
    let (to, mut joined) = joins();
    let (_sends, from_client) = source();
    let _kept = clients.admit(7, "bob", Served, (from_client, Stuck), &to);
    let mut stream = joined.try_recv().unwrap();
    let refused = clients.change(7, NotForYou, &to);
    let served_again = async {
        assert!(ends(&mut stream.source).await);
        clients.change(7, Served, &to).await;
    };
    let ((), ()) = futures::future::join(refused, served_again).await;
    let mut last = None;
    while let Ok(join) = joined.try_recv() {
        last = Some(join);
    }
    let mut last = last.unwrap();
    assert_eq!(last.standing, Served);
    assert!(stays_open(&mut last.source).await);
}

/// A member who may use VPN again joins again from the same ends: the packets it sends after
/// arrive on the new join, and the join before it reads nothing more.
#[tokio::test]
async fn a_client_served_from_now_on_reads_on_from_the_same_ends() {
    let clients = Clients::default();
    let (to, mut joins) = joins();
    let (sends, from_client) = source();
    let (to_client, mut hears) = sink(1200);
    let _kept = clients.admit(8, "gus", NotForYou, (from_client, to_client), &to);
    let mut refused = joins.try_recv().unwrap();
    assert!(stays_open(&mut refused.source).await);

    clients.change(8, Served, &to).await;
    let mut joined = joins.try_recv().expect("joined");
    assert_eq!(joined.standing, Served);
    assert!(ends(&mut refused.source).await, "the refused join ended");
    assert!(hears.try_recv().is_err(), "there was nothing to end");

    let packet = v4(ME, SITE, 60);
    sends.unbounded_send(Ok(packet.clone())).unwrap();
    let read = joined.source.next().await.expect("a packet");
    assert_eq!(read.expect("not an error").0, packet.0);
}

#[tokio::test]
async fn a_connection_that_went_is_forgotten_but_not_its_successor() {
    let clients = Clients::default();
    let (_old_sends, old_source) = source();
    let (_new_sends, new_source) = source();
    let (old_sink, _) = sink(1200);
    let (new_sink, _) = sink(1200);
    let (to, mut joins) = joins();
    let old_kept = clients.admit(7, "bob", Served, (old_source, old_sink), &to);
    let new_kept = clients.admit(7, "bob", Served, (new_source, new_sink), &to);
    let [mut old, mut new] = [joins.try_recv().unwrap(), joins.try_recv().unwrap()];
    assert!(ends(&mut old.source).await, "the replaced join ended");

    drop(old_kept);
    assert_eq!(clients.known().len(), 1, "the newer admission stays");
    assert!(stays_open(&mut new.source).await);
    drop(new_kept);
    assert!(clients.known().is_empty());
    assert!(
        ends(&mut new.source).await,
        "a forgotten connection's join ends"
    );
}
