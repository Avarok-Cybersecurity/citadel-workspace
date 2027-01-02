//! The categories and defaults people decide about apps under, against the approved table written
//! out here. A change to a column is made here too, with a new version: a workspace's saved rules
//! say which version they were read under, so a changed table under an old version would change
//! decisions with nobody told.

use citadel_app_sdk_types::{Capability, GrantCategory, GRANT_TABLE_VERSION};
use GrantCategory::*;

/// Version 1: category, the capabilities on by default, the ones off until someone decides.
const TABLE: [(GrantCategory, &[&str], &[&str]); 6] = [
    (
        Basics,
        &[
            "canvas",
            "ui",
            "events",
            "navigate",
            "log",
            "random",
            "clock",
            "ui.conversation",
            "ui.text",
            "storage.user",
            "storage.local",
        ],
        &[],
    ),
    (
        PagesAndFiles,
        &[
            "nodes.read",
            "nodes.write",
            "md.edit",
            "documents",
            "files.read",
            "files.write",
            "files.opened",
            "storage.files",
        ],
        &[],
    ),
    (
        PeopleAndChat,
        &[
            "members.list",
            "chat.read",
            "chat.send",
            "storage.scope",
            "storage.node",
            "storage.node.authored",
            "storage.blob",
            "window.people",
        ],
        &[],
    ),
    (
        BetweenMembers,
        &[
            "ihttp.serve",
            "ihttp.call",
            "ihttp.p2p.call",
            "group.topic.subscribe",
            "group.topic.publish",
        ],
        &["ihttp.p2p.serve"],
    ),
    (
        ThisDevice,
        &["notifications", "clipboard.write"],
        &["clipboard.read"],
    ),
    (
        Network,
        &[],
        &[
            "net.host",
            "net.host.private",
            "net.host.public",
            "net.server",
            "citadel.session",
        ],
    ),
];

#[test]
fn every_capability_is_where_the_approved_table_puts_it() {
    assert_eq!(GRANT_TABLE_VERSION, 1, "a new version needs a new table");
    let mut placed = 0;
    for (category, everyday, on_request) in TABLE {
        for (names, on) in [(everyday, true), (on_request, false)] {
            for name in names {
                let cap = Capability::from_name(name).expect(name);
                assert_eq!((cap.category(), cap.everyday()), (category, on), "{name}");
                placed += 1;
            }
        }
    }
    assert_eq!(placed, Capability::ALL.len(), "one row each");
}

#[test]
fn what_every_install_holds_unasked_is_basic_and_basics_are_never_off() {
    for cap in Capability::INTRINSIC {
        assert_eq!(cap.category(), Basics, "{}", cap.name());
    }
    for cap in Capability::ALL {
        assert!(cap.category() != Basics || cap.everyday(), "{}", cap.name());
    }
}
