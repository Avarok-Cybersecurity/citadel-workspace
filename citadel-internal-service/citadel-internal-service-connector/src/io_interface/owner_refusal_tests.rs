//! Another user's connection, on every way in. The system's answer is scripted, since a second
//! user cannot be made here; the listeners, the handshakes and the clients are real.

use citadel_io::tokio::io::AsyncWriteExt;

use super::guard_tests::{dial, Outcome};
use super::*;
use crate::io_interface::local_owner::{ConnectionOwners, Lookup, LookupError};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::StatusCode;

const HOSTED: &str = "https://work.avarok.net";

struct SomeoneElses;
impl ConnectionOwners for SomeoneElses {
    fn owners(&mut self, asked: &[Connection]) -> Vec<Lookup> {
        asked.iter().map(|_| Ok(vec![502])).collect()
    }
}

pub(in crate::io_interface) fn someone_elses() -> OwnerCheck {
    OwnerCheck::asking(SomeoneElses, 501).unwrap()
}

/// Serve `interface`; the receiver yields once per connection that reached the service.
fn serve(mut interface: WebSocketInterface) -> (SocketAddr, UnboundedReceiver<()>) {
    let bound = interface.local_addr().unwrap();
    let (tx, reached) = unbounded_channel();
    tokio::spawn(async move {
        while interface.next_connection().await.is_some() {
            let _ = tx.send(());
        }
    });
    (bound, reached)
}

async fn proxied(owners: OwnerCheck) -> (SocketAddr, UnboundedReceiver<()>) {
    let (at, origins) = (
        "127.0.0.1:0".parse().unwrap(),
        OriginPolicy::parse(HOSTED).unwrap(),
    );
    serve(WebSocketInterface::new(at, origins, owners).await.unwrap())
}

async fn native(owners: OwnerCheck) -> (SocketAddr, UnboundedReceiver<()>) {
    let (at, origins) = (
        "127.0.0.1:0".parse().unwrap(),
        OriginPolicy::parse(HOSTED).unwrap(),
    );
    serve(
        WebSocketInterface::new_loopback(at, origins, None, owners)
            .await
            .unwrap(),
    )
}

async fn nothing_reached(mut reached: UnboundedReceiver<()>) {
    let waited = tokio::time::timeout(Duration::from_millis(300), reached.recv()).await;
    assert!(waited.is_err(), "a refused connection reached the service");
}

#[tokio::test]
async fn an_admitted_page_of_another_user_is_told_one_code_and_nothing_else() {
    let (bound, reached) = proxied(someone_elses()).await;
    let mut request = format!("ws://{bound}/").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", HOSTED.parse().unwrap());
    let tcp = TcpStream::connect(bound).await.unwrap();
    let (mut page, _) = tokio_tungstenite::client_async(request, tcp).await.unwrap();
    // Sent at once, as a page does: never read as a request.
    let _ = page.send(Message::Text("{}".into())).await;
    match page.next().await {
        Some(Ok(Message::Close(Some(told)))) => {
            assert_eq!(u16::from(told.code), NOT_YOUR_AGENT);
            assert_eq!(told.reason, "");
        }
        other => panic!("told {other:?}"),
    }
    nothing_reached(reached).await;
}

/// The system gave no answer: that is no caller of this user's either.
#[tokio::test]
async fn a_connection_whose_lookup_failed_is_not_served() {
    struct Unanswered;
    impl ConnectionOwners for Unanswered {
        fn owners(&mut self, asked: &[Connection]) -> Vec<Lookup> {
            asked.iter().map(|_| Err(LookupError::Changing)).collect()
        }
    }
    let (bound, reached) = proxied(OwnerCheck::asking(Unanswered, 501).unwrap()).await;
    let mut request = format!("ws://{bound}/").into_client_request().unwrap();
    let origin = HOSTED.parse().unwrap();
    request.headers_mut().insert("origin", origin);
    let tcp = TcpStream::connect(bound).await.unwrap();
    let (mut page, _) = tokio_tungstenite::client_async(request, tcp).await.unwrap();
    match page.next().await {
        Some(Ok(Message::Close(Some(told)))) => assert_eq!(u16::from(told.code), NOT_YOUR_AGENT),
        other => panic!("told {other:?}"),
    }
    nothing_reached(reached).await;
}

/// The real lookup and real sockets: a caller that closed, with a request sent or without, is known
/// to have gone, and one that is only silent is not.
#[tokio::test]
async fn a_caller_that_closed_is_known_from_one_that_waits() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let bound = listener.local_addr().unwrap();
    for (sends, closes) in [(false, true), (true, true), (false, false), (true, false)] {
        let mut client = TcpStream::connect(bound).await.unwrap();
        let (agents_end, from) = listener.accept().await.unwrap();
        if sends {
            client.write_all(b"GET / HTTP/1.1\r\n").await.unwrap();
        }
        let kept = (!closes).then_some(client);
        tokio::time::sleep(Duration::from_millis(50)).await;
        let caller = TcpCaller {
            connection: Connection::new(Protocol::Tcp, from, bound),
            stream: &agents_end,
        };
        assert_eq!(caller.has_gone(), closes, "sends {sends}, {closes}");
        drop(kept);
    }
}

/// Origin and Host come before the code: a page that is not admitted learns nothing new.
#[tokio::test]
async fn another_users_page_from_elsewhere_gets_the_same_403_as_ever() {
    let (bound, reached) = proxied(someone_elses()).await;
    let host = bound.to_string();
    for (authority, origin) in [
        (host.as_str(), "https://evil.example"),
        ("evil.example", HOSTED),
    ] {
        let seen = dial(bound, authority, &[("origin", origin)]).await;
        assert_eq!(seen, Outcome::Refused(StatusCode::FORBIDDEN));
    }
    nothing_reached(reached).await;
}

/// No Origin, so not a page that could read a code: the connection ends.
#[tokio::test]
async fn another_users_native_client_is_dropped() {
    for (bound, reached) in [
        native(someone_elses()).await,
        proxied(someone_elses()).await,
    ] {
        let tcp = TcpStream::connect(bound).await.unwrap();
        let ended = match tokio_tungstenite::client_async(format!("ws://{bound}/"), tcp).await {
            Ok((mut socket, _)) => !matches!(socket.next().await, Some(Ok(_))),
            Err(_) => true,
        };
        assert!(ended, "the client was told something");
        nothing_reached(reached).await;
    }
}

/// `--connection-owner any-user` switches this check off, and nothing else.
#[tokio::test]
async fn any_user_still_answers_to_origin_and_host() {
    let (bound, mut reached) = proxied(OwnerCheck::any_user()).await;
    let host = bound.to_string();
    let forbidden = Outcome::Refused(StatusCode::FORBIDDEN);
    let evil = dial(bound, &host, &[("origin", "https://evil.example")]).await;
    assert_eq!(evil, forbidden);
    let rebound = dial(bound, "evil.example", &[("origin", HOSTED)]).await;
    assert_eq!(rebound, forbidden);
    let listed = dial(bound, &host, &[("origin", HOSTED)]).await;
    assert_eq!(listed, Outcome::Completed);
    reached.recv().await.expect("the listed page is served");
}
