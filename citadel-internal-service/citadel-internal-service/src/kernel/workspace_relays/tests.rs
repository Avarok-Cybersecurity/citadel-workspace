//! The cache over a link and a codec that are plain values: frames are `member:<tag>` and
//! `test:<id>:<tag>` out, and `relays:<tag>` (a grant) or `none:<tag>` back. The cache's logic is
//! what runs; only the wire encoding (the agent binary's) is stood in for.

use super::*;
use futures::future::BoxFuture;
use std::sync::Mutex as StdMutex;
use std::time::{Duration, UNIX_EPOCH};

const NOW_S: u64 = 1_800_000_000;

fn now() -> SystemTime {
    UNIX_EPOCH + Duration::from_secs(NOW_S)
}

struct Codec;

fn named(label: &str) -> IceServer {
    IceServer {
        urls: vec!["turn:relay.example:3478".into()],
        username: Some("u".into()),
        credential: Some("p".into()),
        label: Some(label.into()),
        region: None,
        priority: None,
        country: None,
    }
}

impl WorkspaceRelayCodec for Codec {
    fn member_relays_query(&self, tag: u64) -> Result<Vec<u8>, String> {
        Ok(format!("member:{tag}").into_bytes())
    }
    fn test_relay_query(&self, server_id: &str, tag: u64) -> Result<Vec<u8>, String> {
        Ok(format!("test:{server_id}:{tag}").into_bytes())
    }
    fn classify(&self, frame: &[u8]) -> RelaySignal {
        let text = String::from_utf8_lossy(frame);
        let grant = || WorkspaceRelays {
            ice_servers: Vec::new(),
            expires_at: NOW_S + 100,
            only_ours: false,
        };
        match text.split_once(':') {
            Some((kind, tag)) if kind.starts_with("relays=") => RelaySignal::Answer {
                tag: tag.parse().unwrap(),
                grant: Some(WorkspaceRelays {
                    ice_servers: kind["relays=".len()..]
                        .split(',')
                        .filter(|l| !l.is_empty())
                        .map(named)
                        .collect(),
                    ..grant()
                }),
                reason: None,
            },
            Some(("relays", tag)) => RelaySignal::Answer {
                tag: tag.parse().unwrap(),
                grant: Some(grant()),
                reason: None,
            },
            Some(("none", tag)) => RelaySignal::Answer {
                tag: tag.parse().unwrap(),
                grant: None,
                reason: Some("not for your role".into()),
            },
            _ => RelaySignal::Unrelated,
        }
    }
}

#[derive(Default)]
struct Link {
    sent: StdMutex<Vec<String>>,
}

impl SessionLink for Link {
    fn send_to_server(&self, _cid: u64, frame: Vec<u8>) -> BoxFuture<'static, Result<(), String>> {
        self.sent
            .lock()
            .unwrap()
            .push(String::from_utf8(frame).unwrap());
        Box::pin(async { Ok(()) })
    }
}

/// Answers the first question `link` carries with `reply(tag)`, from beside the waiting fetch.
async fn answer_first(cache: &WorkspaceRelayCache, link: &Link, cid: u64, reply: &str) {
    loop {
        let first = link.sent.lock().unwrap().first().cloned();
        if let Some(question) = first {
            let tag = question.rsplit(':').next().unwrap();
            assert!(!cache.on_server_frame(cid, format!("{reply}:{tag}").as_bytes()));
            return;
        }
        tokio::task::yield_now().await;
    }
}

#[tokio::test]
async fn a_grant_is_asked_once_and_reused_until_most_of_it_has_passed() {
    let cache = WorkspaceRelayCache::new(Arc::new(Codec));
    let link = Link::default();
    let (grant, ()) = tokio::join!(
        cache.member_relays(7, &link, now()),
        answer_first(&cache, &link, 7, "relays")
    );
    assert_eq!(grant.grant.unwrap().expires_at, NOW_S + 100);
    let soon = now() + Duration::from_secs(79);
    assert!(cache.member_relays(7, &link, soon).await.grant.is_some());
    assert_eq!(link.sent.lock().unwrap().len(), 1, "reused from memory");
}

#[tokio::test(start_paused = true)]
async fn a_refusal_or_silence_is_believed_for_a_minute() {
    let cache = WorkspaceRelayCache::new(Arc::new(Codec));
    let link = Link::default();
    let (grant, ()) = tokio::join!(
        cache.member_relays(7, &link, now()),
        answer_first(&cache, &link, 7, "none")
    );
    assert!(grant.grant.is_none());
    let silent = WorkspaceRelayCache::new(Arc::new(Codec));
    assert!(
        silent.member_relays(8, &link, now()).await.grant.is_none(),
        "timed out"
    );
    let within = now() + REFUSAL_REMEMBERED - Duration::from_secs(1);
    assert!(cache.member_relays(7, &link, within).await.grant.is_none());
    assert!(silent.member_relays(8, &link, within).await.grant.is_none());
    assert_eq!(link.sent.lock().unwrap().len(), 2, "neither asked again");
}

#[test]
fn every_relay_answer_is_kept_from_the_windows_and_nothing_else_is() {
    let cache = WorkspaceRelayCache::new(Arc::new(Codec));
    assert!(
        !cache.on_server_frame(7, b"relays:99"),
        "unasked, still kept"
    );
    assert!(!cache.on_server_frame(7, b"none:99"));
    assert!(cache.on_server_frame(7, b"{\"Response\":{\"Success\":\"ok\"}}"));
}

#[tokio::test]
async fn an_answer_on_another_session_does_not_satisfy_the_question() {
    let cache = WorkspaceRelayCache::new(Arc::new(Codec));
    let link = Link::default();
    let fetch = cache.test_relay(7, "srv-1", &link);
    let other_then_ours = async {
        answer_first(&cache, &link, 8, "relays").await;
        answer_first(&cache, &link, 7, "none").await;
    };
    let (outcome, ()) = tokio::join!(fetch, other_then_ours);
    assert_eq!(outcome, Err("not for your role".to_string()));
    assert_eq!(link.sent.lock().unwrap()[0], "test:srv-1:0");
}

#[test]
fn a_grant_is_reused_for_eighty_percent_of_its_life() {
    let grant = Some(WorkspaceRelays {
        ice_servers: Vec::new(),
        expires_at: NOW_S + 1000,
        only_ours: false,
    });
    assert_eq!(reuse_until(&grant, now()), now() + Duration::from_secs(800));
    assert_eq!(reuse_until(&None, now()), now() + REFUSAL_REMEMBERED);
}

/// An admin disabled a server: the next grant no longer names it, so it is withdrawn (and the
/// caller drains it). The controls: a grant still naming every server, a first grant, and silence.
#[tokio::test(start_paused = true)]
async fn a_server_the_next_grant_drops_is_withdrawn_and_silence_withdraws_nothing() {
    let cache = WorkspaceRelayCache::new(Arc::new(Codec));
    let link = Link::default();
    let later = |s: u64| now() + Duration::from_secs(s);
    let ask = |at: SystemTime, reply: &'static str, nth: usize| {
        let (cache, link) = (&cache, &link);
        async move {
            let (got, ()) = tokio::join!(cache.member_relays(7, link, at), async {
                while link.sent.lock().unwrap().len() < nth {
                    tokio::task::yield_now().await;
                }
                let question = link.sent.lock().unwrap()[nth - 1].clone();
                let tag = question.rsplit(':').next().unwrap();
                assert!(!cache.on_server_frame(7, format!("{reply}:{tag}").as_bytes()));
            });
            got
        }
    };
    assert!(
        ask(now(), "relays=office,cloud", 1)
            .await
            .withdrawn
            .is_empty(),
        "a first grant withdraws nothing"
    );
    assert!(
        ask(later(81), "relays=office,cloud,new", 2)
            .await
            .withdrawn
            .is_empty(),
        "every server still named"
    );
    let dropped = ask(later(162), "relays=cloud", 3).await;
    assert_eq!(
        dropped.withdrawn,
        vec![
            TurnRelayIdentity::new("office", None).unwrap(),
            TurnRelayIdentity::new("new", None).unwrap()
        ]
    );
    let refused = ask(later(243), "none", 4).await;
    assert_eq!(
        refused.withdrawn,
        vec![TurnRelayIdentity::new("cloud", None).unwrap()],
        "no grant at all withdraws the rest"
    );
    let regranted = later(243) + REFUSAL_REMEMBERED;
    assert!(ask(regranted, "relays=cloud", 5).await.withdrawn.is_empty());
    let silent = cache
        .member_relays(7, &link, regranted + Duration::from_secs(81))
        .await;
    assert!(
        silent.withdrawn.is_empty() && silent.grant.is_none(),
        "silence after a grant withdraws nothing"
    );
}

/// The network view reads which relays are the workspace's from memory: no question is asked,
/// and another session's grant is not this one's.
#[tokio::test]
async fn the_granted_relays_are_read_from_memory_without_asking() {
    let cache = WorkspaceRelayCache::new(Arc::new(Codec));
    let link = Link::default();
    assert!(cache.granted(7).is_empty());
    let _ = tokio::join!(
        cache.member_relays(7, &link, now()),
        answer_first(&cache, &link, 7, "relays=office")
    );
    let labels: Vec<String> = cache
        .granted(7)
        .into_iter()
        .map(|r| r.relay.label)
        .collect();
    assert_eq!(labels, ["office"]);
    assert!(cache.granted(8).is_empty());
    assert_eq!(link.sent.lock().unwrap().len(), 1, "granted asks nothing");
}

/// A question nobody answered (the link was down mid-reconnect, or the answer was late) says
/// nothing about the grant: the relays already held, still unexpired, stay listed and dialled.
/// Found live: after a reconnect the network view said no relays were listed while all of them
/// were up, because the silent question had written "no grant" over the one held.
#[tokio::test(start_paused = true)]
async fn silence_keeps_the_grant_already_held() {
    let cache = WorkspaceRelayCache::new(Arc::new(Codec));
    let link = Link::default();
    let _ = tokio::join!(
        cache.member_relays(7, &link, now()),
        answer_first(&cache, &link, 7, "relays=office")
    );
    let refresh = now() + Duration::from_secs(81);
    let silent = cache.member_relays(7, &link, refresh).await;
    assert_eq!(
        link.sent.lock().unwrap().len(),
        2,
        "asked again, unanswered"
    );
    assert!(silent.grant.is_some(), "the held grant is still given");
    let labels: Vec<String> = cache
        .granted(7)
        .into_iter()
        .map(|r| r.relay.label)
        .collect();
    assert_eq!(labels, ["office"], "and still listed");
    let expired = cache
        .member_relays(7, &link, now() + Duration::from_secs(200))
        .await;
    assert!(expired.grant.is_none(), "an expired grant is not dialled");
}
