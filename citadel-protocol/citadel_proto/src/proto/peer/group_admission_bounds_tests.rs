//! How many requests to join a server keeps waiting.

use super::tests::group;
use super::*;
use crate::proto::packet_processor::includes::Instant;
use citadel_io::tokio;
use citadel_types::proto::MessageGroupOptions;

#[tokio::test]
async fn requests_waiting_are_bounded_and_invitations_are_not() {
    let group = group(GroupType::Private).await;
    let ask = |asker| group.layer.request_join(asker, group.key);
    for asker in 0..MAX_REQUESTS_PER_GROUP as u64 {
        assert_eq!(ask(asker).await, Asked::Waiting);
    }
    assert_eq!(ask(1).await, Asked::Waiting, "asked already");
    assert_eq!(ask(group.outsider).await, Asked::TooMany);
    let invited = vec![group.outsider];
    group.layer.invite_to_group(group.key, invited).await;
    assert!(group.accept(group.outsider, group.outsider).await);
}

#[tokio::test]
async fn one_account_waits_in_only_so_many_groups() {
    let group = group(GroupType::Private).await;
    let (layer, asker) = (&group.layer, group.outsider);
    let first = citadel_user::device_cert::FIRST_DEVICE;
    layer.admit(group.invitee, first, Instant::now());
    let _ = layer.register_peer(group.invitee).await.unwrap();
    let another = |owner, id| async move {
        let options = MessageGroupOptions {
            id,
            ..Default::default()
        };
        let nobody = vec![];
        let made = layer.create_new_message_group(owner, &nobody, options);
        made.await.unwrap()
    };
    for id in 1..=MAX_REQUESTS_PER_ACCOUNT as u128 {
        // One owner owns no more than this many groups, and has one already.
        let owner = if id % 2 == 0 {
            group.owner
        } else {
            group.invitee
        };
        let key = another(owner, id).await;
        assert_eq!(layer.request_join(asker, key).await, Asked::Waiting);
    }
    assert_eq!(layer.request_join(asker, group.key).await, Asked::TooMany);
}
