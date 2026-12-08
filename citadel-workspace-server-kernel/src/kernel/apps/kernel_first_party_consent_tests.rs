//! A first-party app runs for every member it reaches without asking (`consent_default`): its
//! topic answers at once, the member's list says it is allowed (so no page asks), and a member
//! who takes it back is refused until they allow it again. A third-party app still asks
//! (`kernel_peer_tests::consent_is_each_members_own_and_both_ends_need_it`).

use super::kernel_provisioned_tests::{allow_topics, provisioned, topic};
use super::test_runtime::ask_on;
use super::test_support::Kernel;
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_protocol::AppsRequest;
use citadel_workspace_types::apps_responses::AppsResponse;

async fn take_back(kernel: &Kernel, who: &str, id: &str) {
    let request = AppsRequest::SetPeerConsentForMe {
        install_id: id.into(),
        serve: false,
        call: false,
        topics: false,
    };
    ask_on(kernel, who, None, request).await;
}

#[tokio::test]
async fn a_first_party_install_s_topic_answers_every_member_without_asking() {
    let (kernel, id) = provisioned().await;
    for who in ["boss", "alice"] {
        let answer = topic(&kernel, who, &id).await;
        assert!(
            matches!(answer, AppsResponse::TopicGroup { .. }),
            "{who}: {answer:?}"
        );
    }
}

#[tokio::test]
async fn a_member_s_list_says_a_first_party_install_is_allowed_so_nobody_is_asked() {
    let (kernel, id) = provisioned().await;
    match ask_on(&kernel, "alice", None, AppsRequest::ListInstalls).await {
        AppsResponse::Installs { peer_for_me, .. } => {
            let mine = peer_for_me.iter().find(|p| p.install_id == id);
            let consent = mine.map(|p| p.consent).expect("listed with its default");
            assert!(consent.serve && consent.call && consent.topics);
            assert_ne!(consent.at_ms, 0, "zero reads as never answered");
        }
        other => panic!("{other:?}"),
    }
}

#[tokio::test]
async fn a_member_who_takes_a_first_party_default_back_is_refused_until_they_allow_it() {
    let (kernel, id) = provisioned().await;
    take_back(&kernel, "alice", &id).await;
    assert_eq!(
        topic(&kernel, "alice", &id).await,
        AppsResponse::Refused(AppsRefusal::Unavailable),
        "taken back"
    );
    let boss = topic(&kernel, "boss", &id).await;
    assert!(
        matches!(boss, AppsResponse::TopicGroup { .. }),
        "one member's say is their own: {boss:?}"
    );
    allow_topics(&kernel, "alice", &id).await;
    let again = topic(&kernel, "alice", &id).await;
    assert!(
        matches!(again, AppsResponse::TopicGroup { .. }),
        "{again:?}"
    );
}
