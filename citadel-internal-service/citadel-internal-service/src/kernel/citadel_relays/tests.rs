//! The agent's own Citadel relays over a link and a codec that are plain values: questions go
//! out as `citadel:<tag>`, and the stand-in server answers `relays:<tag>` (a grant) or
//! `none:<tag>` at once. Only the server link and the wire encoding are stood in for: they are
//! the I/O boundary (the C2S link) and the agent binary's encoding. The cache, the choice and the
//! refresher are the production code.

use super::*;
use crate::kernel::workspace_relays::RelaySignal;
use futures::future::BoxFuture;
use std::sync::Mutex as StdMutex;
use std::time::UNIX_EPOCH;

const NOW_S: u64 = 1_800_000_000;
const LIFETIME_S: u64 = 1000;
const CID: u64 = 7;

fn now() -> SystemTime {
    UNIX_EPOCH + Duration::from_secs(NOW_S)
}

fn server(label: &str) -> IceServer {
    IceServer {
        urls: vec!["turn:relay.example:3478?transport=udp".into()],
        username: Some("u".into()),
        credential: Some("p".into()),
        label: Some(label.into()),
        region: None,
        priority: Some(0),
        country: None,
    }
}

fn grant() -> WorkspaceRelays {
    WorkspaceRelays {
        ice_servers: vec![server("Avarok relay 1")],
        expires_at: NOW_S + LIFETIME_S,
        only_ours: false,
    }
}

struct Codec;

impl WorkspaceRelayCodec for Codec {
    fn member_relays_query(&self, tag: u64) -> Result<Vec<u8>, String> {
        Ok(format!("citadel:{tag}").into_bytes())
    }
    fn test_relay_query(&self, _: &str, _: u64) -> Result<Vec<u8>, String> {
        Err("unused".into())
    }
    fn classify(&self, frame: &[u8]) -> RelaySignal {
        let text = String::from_utf8_lossy(frame);
        match text.split_once(':') {
            Some(("relays", tag)) => RelaySignal::Answer {
                tag: tag.parse().unwrap(),
                grant: Some(grant()),
                reason: None,
            },
            Some(("none", tag)) => RelaySignal::Answer {
                tag: tag.parse().unwrap(),
                grant: None,
                reason: Some("old server".into()),
            },
            _ => RelaySignal::Unrelated,
        }
    }
}

/// A server that answers each question at once with `reply` (`relays`, `none`), or never.
struct Server {
    relays: Arc<CitadelRelays>,
    reply: Option<&'static str>,
    asked: StdMutex<Vec<String>>,
}

impl SessionLink for Server {
    fn send_to_server(&self, cid: u64, frame: Vec<u8>) -> BoxFuture<'static, Result<(), String>> {
        let question = String::from_utf8(frame).unwrap();
        if let (Some(reply), Some(tag)) = (self.reply, question.strip_prefix("citadel:")) {
            assert!(!self
                .relays
                .cache
                .on_server_frame(cid, format!("{reply}:{tag}").as_bytes()));
        }
        self.asked.lock().unwrap().push(question);
        Box::pin(async { Ok(()) })
    }
}

fn scene(reply: Option<&'static str>) -> (Arc<CitadelRelays>, Server) {
    let relays = Arc::new(CitadelRelays::new(Arc::new(Codec)));
    let server = Server {
        relays: relays.clone(),
        reply,
        asked: StdMutex::default(),
    };
    (relays, server)
}

fn window(expires_at: u64) -> PeerTurnConfig {
    PeerTurnConfig {
        policy: TurnPolicy::Fallback,
        ice_servers: vec![server("Window relay")],
        expires_at,
    }
}

/// After a restart no window has sent a relay; the agent's own dial asks the server and carries
/// Citadel's relays anyway.
#[tokio::test]
async fn a_dial_after_a_restart_carries_relays_with_no_window_involved() {
    let (relays, server) = scene(Some("relays"));
    let turn = relay_for_attempt_with(Some(&relays), &server, CID, None, now()).await;
    assert_eq!(turn, Some(as_turn(&grant())));
    assert!(
        relay_config(turn.as_ref(), now()).is_some(),
        "the SDK would get no relay"
    );
    assert_eq!(server.asked.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn a_usable_window_config_wins_and_nothing_is_asked() {
    let (relays, server) = scene(Some("relays"));
    let given = window(NOW_S + 60);
    let turn = relay_for_attempt_with(Some(&relays), &server, CID, Some(&given), now()).await;
    assert_eq!(turn, Some(given));
    assert!(server.asked.lock().unwrap().is_empty());
}

#[tokio::test]
async fn an_expired_window_config_gives_way_to_the_agents_grant() {
    let (relays, server) = scene(Some("relays"));
    let stale = window(NOW_S - 1);
    let turn = relay_for_attempt_with(Some(&relays), &server, CID, Some(&stale), now()).await;
    assert_eq!(turn, Some(as_turn(&grant())));
}

#[tokio::test]
async fn an_older_server_leaves_the_attempt_as_it_was() {
    let (relays, server) = scene(Some("none"));
    assert_eq!(
        relay_for_attempt_with(Some(&relays), &server, CID, None, now()).await,
        None
    );
    let (_, silent) = scene(None);
    assert_eq!(
        relay_for_attempt_with(None, &silent, CID, None, now()).await,
        None
    );
}

#[test]
fn citadels_relays_are_a_fallback_never_relay_only() {
    assert_eq!(as_turn(&grant()).policy, TurnPolicy::Fallback);
}

#[test]
fn the_view_lists_the_window_relays_while_usable_and_the_agents_otherwise() {
    let label = |l: Vec<IceServer>| l.into_iter().map(|s| s.label.unwrap()).collect::<Vec<_>>();
    assert_eq!(
        label(listed(Some(&window(NOW_S + 60)), Some(grant()), now())),
        ["Window relay"]
    );
    assert_eq!(
        label(listed(Some(&window(NOW_S - 1)), Some(grant()), now())),
        ["Avarok relay 1"]
    );
    assert_eq!(
        label(listed(None, Some(grant()), now())),
        ["Avarok relay 1"]
    );
    assert!(listed(None, None, now()).is_empty());
}

#[test]
fn a_grant_is_asked_for_again_at_80_percent_of_its_lifetime() {
    assert_eq!(
        next_ask(&Some(grant()), 0, now()),
        Duration::from_secs(LIFETIME_S * 80 / 100)
    );
    let dying = WorkspaceRelays {
        expires_at: NOW_S,
        ..grant()
    };
    assert_eq!(next_ask(&Some(dying), 0, now()), LEAST_PATIENT);
}

#[test]
fn a_server_with_nothing_to_give_is_asked_ever_less_often() {
    let waits: Vec<u64> = (1..=7)
        .map(|m| next_ask(&None, m, now()).as_secs())
        .collect();
    assert_eq!(waits, [60, 120, 240, 480, 960, 1800, 1800]);
    assert_eq!(next_ask(&None, u32::MAX, now()), MOST_PATIENT);
}

/// The workspace cache keeps every relay answer from the windows; the Citadel cache must still
/// see an answer to its own question behind it.
#[tokio::test]
async fn every_relay_cache_reads_an_answer_before_it_is_kept() {
    let workspace = WorkspaceRelayCache::new(Arc::new(Codec));
    let (relays, server) = scene(None);
    let asking = relays.cache.member_relays(CID, &server, now());
    let answering = async {
        let tag = loop {
            if let Some(q) = server.asked.lock().unwrap().first().cloned() {
                break q.strip_prefix("citadel:").unwrap().to_string();
            }
            tokio::task::yield_now().await;
        };
        assert_eq!(tag.parse::<u64>().unwrap(), CITADEL_TAGS_FROM);
        let frame = format!("relays:{tag}");
        assert!(!pass_relay_answer(
            [&workspace, &relays.cache].into_iter(),
            CID,
            frame.as_bytes()
        ));
    };
    let (asked, ()) = tokio::join!(asking, answering);
    assert_eq!(asked.grant, Some(grant()));
    assert!(pass_relay_answer(
        [&workspace, &relays.cache].into_iter(),
        CID,
        b"{\"other\":1}"
    ));
}

#[tokio::test(start_paused = true)]
async fn the_refresher_holds_a_grant_while_the_session_lives_and_runs_once_per_session() {
    let (relays, server) = scene(Some("relays"));
    let link: Arc<dyn SessionLink> = Arc::new(server);
    let alive = Arc::new(std::sync::atomic::AtomicBool::new(true));
    let still = alive.clone();
    let running = tokio::spawn(keep_fresh(
        relays.clone(),
        link.clone(),
        CID,
        move || still.load(std::sync::atomic::Ordering::SeqCst),
        now,
    ));
    tokio::task::yield_now().await;
    assert_eq!(relays.cache.held(CID), Some(grant()));
    let again = keep_fresh(relays.clone(), link, CID, || true, now);
    tokio::time::timeout(Duration::from_millis(1), again)
        .await
        .expect("a second refresher returns at once");
    alive.store(false, std::sync::atomic::Ordering::SeqCst);
    tokio::time::advance(Duration::from_secs(LIFETIME_S)).await;
    running.await.unwrap();
    assert!(relays.refreshing.lock().is_empty());
}
