use super::*;
use futures::future::BoxFuture;
use std::sync::Arc;

/// The codec's whole contract, in a line format: `answer <tag> <relay|->`.
struct Lines;

impl DatagramPairCodec for Lines {
    fn seat_query(
        &self,
        tag: u64,
        peer: &str,
        nonce: &str,
        relay: Option<&str>,
    ) -> Result<Vec<u8>, String> {
        Ok(format!("ask {tag} {peer} {nonce} {}", relay.unwrap_or("-")).into_bytes())
    }

    fn classify(&self, frame: &[u8]) -> PairSignal {
        let text = String::from_utf8_lossy(frame);
        let mut words = text.split(' ');
        if words.next() != Some("answer") {
            return PairSignal::Unrelated;
        }
        let tag = words
            .next()
            .and_then(|t| t.parse().ok())
            .unwrap_or(u64::MAX);
        let grant = words
            .next()
            .filter(|r| *r != "-")
            .map(|relay| PairSeatGrant {
                relay_id: relay.into(),
                url: "https://edge.example/p/secret-token".into(),
                expires_at: 600,
                renew_by: 480,
            });
        PairSignal::Answer { tag, grant }
    }
}

/// A link that records each frame sent and answers it through the pairs, as the server would.
struct Server {
    pairs: Arc<DatagramPairs>,
    answer_as: u64,
    sent: Mutex<Vec<String>>,
}

impl SessionLink for Arc<Server> {
    fn send_to_server(&self, _: u64, frame: Vec<u8>) -> BoxFuture<'static, Result<(), String>> {
        let text = String::from_utf8(frame).unwrap();
        let tag = text.split(' ').nth(1).unwrap().to_string();
        self.sent.lock().push(text);
        let server = self.clone();
        Box::pin(async move {
            let kept = !server
                .pairs
                .on_server_frame(server.answer_as, format!("answer {tag} turn1").as_bytes());
            assert!(kept, "a pair answer never reaches a window");
            Ok(())
        })
    }
}

fn server(answer_as: u64) -> Arc<Server> {
    Arc::new(Server {
        pairs: Arc::new(DatagramPairs::new(
            Box::new(Lines),
            WebTransportPathTrust::WebPki,
        )),
        answer_as,
        sent: Mutex::default(),
    })
}

#[tokio::test]
async fn the_seat_asked_for_is_the_answer_read_off_the_link() {
    let link = server(7);
    let grant = link.pairs.ask(7, &link, "bob", "00ff", None).await;
    assert_eq!(grant.map(|g| g.relay_id), Some("turn1".to_string()));
    assert_eq!(link.sent.lock().as_slice(), ["ask 0 bob 00ff -"]);
}

#[tokio::test(start_paused = true)]
async fn another_sessions_answer_does_not_resolve_this_sessions_question() {
    let link = server(8);
    assert_eq!(
        link.pairs.ask(7, &link, "bob", "00ff", Some("turn1")).await,
        None
    );
}

#[test]
fn every_pair_answer_is_kept_from_the_windows_and_nothing_else_is() {
    let pairs = DatagramPairs::new(Box::new(Lines), WebTransportPathTrust::WebPki);
    assert!(
        !pairs.on_server_frame(1, b"answer 99 turn1"),
        "unasked, still kept"
    );
    assert!(!pairs.on_server_frame(1, b"answer 99 -"));
    assert!(pairs.on_server_frame(1, b"workspace frame"));
}

#[test]
fn a_grant_never_prints_its_url() {
    let PairSignal::Answer {
        grant: Some(grant), ..
    } = Lines.classify(b"answer 1 turn1")
    else {
        panic!("a grant");
    };
    assert!(!format!("{grant:?}").contains("secret-token"));
}
