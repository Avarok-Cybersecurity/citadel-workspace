use super::*;
use crate::proto::packet_processor::includes::Instant;
use crate::proto::peer::group_persistence::GROUPS;
use crate::proto::peer::group_succession::Leave;
use crate::proto::peer::mailbox::tests::{register, Manager};
use citadel_crypt::ratchets::stacked::StackedRatchet;
use citadel_io::tokio;
use citadel_treekem::KeyPackage;
use citadel_types::proto::MessageGroupOptions;
use citadel_user::backend::BackendType;
use citadel_user::serialization::SyncIO;

type Layer = CitadelNodePeerLayer<StackedRatchet>;

pub(super) struct Group {
    manager: Manager,
    pub(super) layer: Layer,
    pub(super) key: MessageGroupKey,
    pub(super) owner: u64,
    /// Invited at creation; not in yet.
    pub(super) invitee: u64,
    /// Neither invited nor in.
    pub(super) outsider: u64,
}

pub(super) async fn group(group_type: GroupType) -> Group {
    let manager = Manager::new(BackendType::InMemory, None, None, None)
        .await
        .unwrap();
    let owner = register(&manager, "owner").await;
    let invitee = register(&manager, "invitee").await;
    let outsider = register(&manager, "outsider").await;
    let layer = Layer::new(manager.get_persistence_handler().clone());
    let first = citadel_user::device_cert::FIRST_DEVICE;
    layer.admit(owner, first, Instant::now());
    let _ = layer.register_peer(owner).await.unwrap();
    let options = MessageGroupOptions {
        group_type,
        ..Default::default()
    };
    let key = layer
        .create_new_message_group(owner, &vec![invitee], options)
        .await
        .unwrap();
    Group {
        manager,
        layer,
        key,
        owner,
        invitee,
        outsider,
    }
}

impl Group {
    pub(super) async fn accept(&self, asker: u64, target: u64) -> bool {
        self.layer.accept_into_group(self.key, asker, target).await
    }

    async fn is_in(&self, cid: u64) -> bool {
        let members = self.layer.get_peers_in_message_group(self.key).await;
        members.unwrap().contains(&cid)
    }

    /// The registry as a server started again over the same storage has it.
    async fn restart(&mut self) {
        self.layer = Layer::new(self.manager.get_persistence_handler().clone());
        let dissolved = self.layer.restore_persisted_groups().await.unwrap();
        assert!(dissolved.is_empty());
    }
}

#[tokio::test]
async fn an_account_that_asked_does_not_answer_its_own_request() {
    let mut group = group(GroupType::Private).await;
    let asker = group.outsider;
    let asked = group.layer.request_join(asker, group.key).await;
    assert_eq!(asked, Asked::Waiting);
    assert!(!group.accept(asker, asker).await);
    group.restart().await;
    assert!(!group.accept(asker, asker).await, "after a restart");
    assert!(!group.is_in(asker).await);
    assert!(group.accept(group.owner, asker).await, "the owner does");
    assert!(group.is_in(asker).await);
}

#[tokio::test]
async fn an_invited_account_answers_for_itself_and_nobody_answers_for_it() {
    let mut group = group(GroupType::Private).await;
    let (owner, invitee, outsider) = (group.owner, group.invitee, group.outsider);
    assert!(!group.accept(outsider, invitee).await, "a third account");
    assert!(!group.accept(owner, invitee).await, "its owner");
    group.restart().await;
    assert!(group.accept(invitee, invitee).await, "after a restart");
    assert!(group.is_in(invitee).await);
}

#[tokio::test]
async fn an_invited_account_that_also_asks_is_admitted_by_either() {
    for by_owner in [true, false] {
        let group = group(GroupType::Private).await;
        let invitee = group.invitee;
        let asked = group.layer.request_join(invitee, group.key).await;
        assert_eq!(asked, Asked::Waiting);
        let asker = if by_owner { group.owner } else { invitee };
        assert!(group.accept(asker, invitee).await, "by owner: {by_owner}");
    }
}

#[tokio::test]
async fn an_unrecorded_entry_is_the_owners_to_accept_or_to_invite_again() {
    let mut group = group(GroupType::Private).await;
    let (key, owner, invitee) = (group.key, group.owner, group.invitee);
    let pers = group.manager.get_persistence_handler().clone();
    let rows = pers.get_byte_map_values_by_key(owner, 0, GROUPS).await;
    let (sub, mut row) = rows.unwrap().into_iter().next().unwrap();
    // As a released server writes it: without the one pending account's two flags and their count.
    row.truncate(row.len() - 10);
    let stored = pers.store_byte_map_value(owner, 0, GROUPS, &sub, row).await;
    let _ = stored.unwrap();
    group.restart().await;
    assert!(!group.accept(invitee, invitee).await);
    group.layer.invite_to_group(key, vec![invitee]).await;
    assert!(group.accept(invitee, invitee).await, "invited again");
    assert!(Pending::UNRECORDED.admits(owner, invitee, owner));
}

#[tokio::test]
async fn only_the_owner_or_the_account_itself_declines() {
    let group = group(GroupType::Private).await;
    let (key, invitee) = (group.key, group.invitee);
    let decline = |asker| group.layer.decline_from_group(key, asker, invitee);
    assert!(!decline(group.outsider).await);
    assert!(decline(group.owner).await);
    assert!(!group.accept(invitee, invitee).await, "declined");
    group.layer.invite_to_group(key, vec![invitee]).await;
    assert!(decline(invitee).await);
    assert!(!group.accept(invitee, invitee).await, "it declined");
}

#[tokio::test]
async fn a_removed_member_does_not_let_itself_back_in() {
    for leaves in [false, true] {
        let group = group(GroupType::Private).await;
        let (key, invitee) = (group.key, group.invitee);
        assert!(group.accept(invitee, invitee).await);
        // Invited again while it is in: an entry beside its membership.
        group.layer.invite_to_group(key, vec![invitee]).await;
        if leaves {
            let left = group.layer.leave_group(key, invitee).await;
            assert!(matches!(left, Leave::Left { .. }));
        } else {
            let peers = vec![invitee];
            let removed = group
                .layer
                .remove_peers_from_message_group(key, peers)
                .await;
            assert_eq!(removed.unwrap().0, vec![invitee]);
        }
        assert!(!group.accept(invitee, invitee).await, "leaves: {leaves}");
        assert!(!group.is_in(invitee).await);
    }
}

#[tokio::test]
async fn a_former_owner_answers_for_nobody() {
    let group = group(GroupType::Private).await;
    let (key, creator, next, asker) = (group.key, group.owner, group.invitee, group.outsider);
    assert!(group.accept(next, next).await);
    assert_eq!(group.layer.request_join(asker, key).await, Asked::Waiting);
    let left = group.layer.leave_group(key, creator).await;
    assert!(matches!(left, Leave::Transferred { owner, .. } if owner == next));
    assert!(!group.accept(creator, asker).await);
    assert!(!group.layer.decline_from_group(key, creator, asker).await);
    assert!(group.accept(next, asker).await, "the owner now");
}

fn package_naming(cid: u64) -> Vec<u8> {
    let made = KeyPackage::generate(cid, &[7; 32]).unwrap();
    made.serialize_to_vector().unwrap()
}

#[tokio::test]
async fn a_key_package_goes_to_the_owner_from_a_member_and_in_its_own_name() {
    let group = group(GroupType::Private).await;
    let (owner, member, outsider) = (group.owner, group.invitee, group.outsider);
    let to = |sender, joiner, named| {
        let layer = &group.layer;
        async move {
            let payload = package_naming(named);
            let named = (joiner, payload.as_slice());
            layer.key_package_recipient(group.key, sender, named).await
        }
    };
    assert_eq!(to(member, member, member).await, None, "only invited");
    assert!(group.accept(member, member).await);
    assert_eq!(to(member, member, member).await, Some(owner));
    assert_eq!(to(member, outsider, member).await, None);
    assert_eq!(to(member, member, owner).await, None);
    assert_eq!(to(outsider, outsider, outsider).await, None);
}

#[tokio::test]
async fn anyone_enters_a_public_group_and_waits_nowhere() {
    let group = group(GroupType::Public).await;
    let asker = group.outsider;
    let asked = group.layer.request_join(asker, group.key).await;
    assert_eq!(asked, Asked::Member);
    assert!(group.is_in(asker).await);
    assert!(!group.accept(asker, asker).await, "nothing is waiting");
}

#[tokio::test]
async fn a_group_is_shown_to_those_it_concerns() {
    let group = group(GroupType::Private).await;
    let (key, owner) = (group.key, group.owner);
    let shown = |asker, contact| group.layer.groups_shown_to(asker, owner, contact);
    assert_eq!(shown(owner, false).await, vec![key]);
    assert_eq!(shown(group.invitee, false).await, vec![key]);
    assert_eq!(shown(group.outsider, true).await, vec![key], "a contact");
    assert!(shown(group.outsider, false).await.is_empty());
}
