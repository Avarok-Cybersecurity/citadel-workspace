//! What each interface says of itself (`IOInterface::serves_only_its_user`), which decides whether
//! the agent lends account records: yes only from one that checks whose connections it takes, or
//! that nobody else can reach.

use super::browser::BrowserInterface;
use super::in_memory::InMemoryInterface;
use super::local_owner::OwnerCheck;
use super::origin_policy::OriginPolicy;
use super::tcp::TcpIOInterface;
use super::websockets::WebSocketInterface;
use super::webtransport::certs::driver::now_unix;
use super::webtransport::certs::{ServedCerts, StoredCert};
use super::webtransport::WebTransportInterface;
use super::IOInterface;
use citadel_io::tokio;
use citadel_io::tokio::sync::watch;

fn same_user() -> OwnerCheck {
    OwnerCheck::same_user_in_tests().unwrap()
}

fn origins() -> OriginPolicy {
    OriginPolicy::parse("https://work.avarok.net").unwrap()
}

async fn websocket(check: OwnerCheck) -> WebSocketInterface {
    let bind = "127.0.0.1:0".parse().unwrap();
    WebSocketInterface::new(bind, origins(), check)
        .await
        .unwrap()
}

fn webtransport(check: OwnerCheck) -> WebTransportInterface {
    let (_tx, certs) = watch::channel(ServedCerts {
        served: StoredCert::mint(now_unix()).unwrap(),
        next: [7; 32],
    });
    let provider = tokio_rustls::rustls::crypto::aws_lc_rs::default_provider();
    WebTransportInterface::bind(0, origins(), check, certs, provider.into()).unwrap()
}

#[tokio::test]
async fn a_websocket_says_what_its_check_does() {
    assert!(websocket(same_user()).await.serves_only_its_user());
    assert!(!websocket(OwnerCheck::any_user())
        .await
        .serves_only_its_user());
}

#[tokio::test]
async fn webtransport_says_what_its_check_does() {
    assert!(webtransport(same_user()).serves_only_its_user());
    assert!(!webtransport(OwnerCheck::any_user()).serves_only_its_user());
}

#[tokio::test]
async fn both_together_say_yes_only_where_each_does() {
    let any = OwnerCheck::any_user;
    let cases = [
        (Some(same_user()), Some(same_user()), true),
        (Some(same_user()), Some(any()), false),
        (Some(any()), Some(same_user()), false),
        (Some(same_user()), None, true),
        (Some(any()), None, false),
        (None, Some(same_user()), true),
        (None, Some(any()), false),
    ];
    for (n, (ws, wt, only)) in cases.into_iter().enumerate() {
        let ws = match ws {
            Some(check) => Some(websocket(check).await),
            None => None,
        };
        let both = BrowserInterface::new(ws, wt.map(webtransport)).unwrap();
        assert_eq!(both.serves_only_its_user(), only, "case {n}");
    }
}

#[tokio::test]
async fn tcp_checks_nobody_and_in_memory_has_nobody_else() {
    let tcp = TcpIOInterface::new("127.0.0.1:0").await.unwrap();
    assert!(!tcp.serves_only_its_user());
    let in_memory = InMemoryInterface {
        sink: None,
        stream: None,
    };
    assert!(in_memory.serves_only_its_user());
}
