use super::*;

/// A row without its relay options.
#[derive(Serialize, Deserialize)]
struct RowWithoutRelayOptions {
    options: (GroupType, u128, GroupHierarchyMode),
    members: Vec<u64>,
    pending: Vec<u64>,
}

fn persisted(ephemeral: bool, limits: Option<GroupMessageLimits>) -> PersistedGroup {
    PersistedGroup {
        owner: 2,
        options: MessageGroupOptions {
            group_type: GroupType::Private,
            id: 7,
            hierarchy: GroupHierarchyMode::Flat,
            ephemeral,
            limits,
            retention: Some(std::time::Duration::from_secs(7)),
            replay: None,
        },
        members: vec![1, 2],
        pending: vec![(3, Pending::INVITED), (5, Pending::REQUESTED)],
        tree: 4,
    }
}

#[test]
fn a_row_without_its_relay_options_is_refused() {
    let row = RowWithoutRelayOptions {
        options: (GroupType::Private, 7, GroupHierarchyMode::Flat),
        members: vec![1, 2],
        pending: vec![3],
    }
    .serialize_to_vector()
    .unwrap();
    assert!(decode(&row).is_err());
}

#[test]
fn the_relay_options_round_trip() {
    let limits = GroupMessageLimits::new(64, 2).ok();
    let bytes = encode(persisted(true, limits)).unwrap();
    let read = decode(&bytes).unwrap();
    assert!(read.options.ephemeral);
    assert_eq!(read.options.limits, limits);
    assert_eq!(
        read.options.retention,
        Some(std::time::Duration::from_secs(7))
    );
    assert_eq!(read.members, vec![1, 2]);
    assert_eq!(
        read.pending,
        vec![(3, Pending::INVITED), (5, Pending::REQUESTED)]
    );
    assert_eq!(read.tree, 4);
    assert_eq!(read.owner, 2);
}
/// The row as every release up to agent 0.15.38 declares it, copied so that a change to the types
/// above cannot change it too.
#[derive(Serialize, Deserialize, Debug, PartialEq)]
struct ReleasedRow {
    options: (GroupType, u128, GroupHierarchyMode),
    members: Vec<u64>,
    pending: Vec<u64>,
    relay: (
        bool,
        Option<GroupMessageLimits>,
        Option<std::time::Duration>,
    ),
    tree: u64,
    owner: u64,
}

fn released() -> ReleasedRow {
    ReleasedRow {
        options: (GroupType::Private, 7, GroupHierarchyMode::Flat),
        members: vec![1, 2],
        pending: vec![3, 5],
        relay: (false, None, Some(std::time::Duration::from_secs(7))),
        tree: 4,
        owner: 2,
    }
}

#[test]
fn a_released_server_reads_a_row_written_here() {
    let bytes = encode(persisted(false, None)).unwrap();
    assert_eq!(
        ReleasedRow::deserialize_from_vector(&bytes).unwrap(),
        released()
    );
}

#[test]
fn a_released_row_reads_with_its_pending_accounts_unrecorded() {
    let read = decode(&released().serialize_to_vector().unwrap()).unwrap();
    assert_eq!(
        read.pending,
        vec![(3, Pending::UNRECORDED), (5, Pending::UNRECORDED)]
    );
    assert_eq!((read.members, read.tree, read.owner), (vec![1, 2], 4, 2));
}

#[test]
fn a_row_with_more_or_fewer_entries_than_pending_accounts_reads_with_all_unrecorded() {
    for entries in [1, 3] {
        let row = StoredGroupAndPending {
            group: persisted(false, None).into(),
            how: vec![Pending::INVITED; entries],
        };
        let read = decode(&row.serialize_to_vector().unwrap()).unwrap();
        assert_eq!(
            read.pending,
            vec![(3, Pending::UNRECORDED), (5, Pending::UNRECORDED)],
            "{entries} entries"
        );
    }
}
