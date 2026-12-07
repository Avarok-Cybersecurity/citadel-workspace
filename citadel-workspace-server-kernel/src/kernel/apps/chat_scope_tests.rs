//! A group chat or a direct chat as an install scope: whom it reaches, that it stays inside the
//! app's audience as `Users` does, and that only one of the chat's members may install into it.

use super::audience::{scope_reach_within_audience, scope_reaches};
use super::rules::may_install_at;
use super::test_facts::{holds, perms, Facts};
use citadel_workspace_types::apps::{AppAudience, InstallScope, ScopeKind};
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::structs::Permission;

fn names(list: &[&str]) -> Vec<String> {
    list.iter().map(|n| n.to_string()).collect()
}

fn group(members: &[&str]) -> InstallScope {
    InstallScope::GroupChat {
        group_id: "g1".into(),
        members: names(members),
    }
}

fn peer(members: &[&str]) -> InstallScope {
    InstallScope::PeerChat {
        members: names(members),
    }
}

const CHATS: [ScopeKind; 2] = [ScopeKind::GroupChat, ScopeKind::PeerChat];

#[test]
fn a_chat_reaches_its_members_and_nobody_else() {
    let facts = Facts::sample();
    for scope in [group(&["alice", "bob"]), peer(&["alice", "bob"])] {
        assert!(scope_reaches(&scope, "alice", &facts), "{scope:?}");
        assert!(scope_reaches(&scope, "bob", &facts), "{scope:?}");
        assert!(!scope_reaches(&scope, "carol", &facts), "{scope:?}");
    }
    assert!(
        !scope_reaches(&group(&["alice", "dave"]), "dave", &facts),
        "named, but not a member of the workspace"
    );
}

#[test]
fn a_chat_stays_inside_the_audience_and_names_only_members() {
    let facts = Facts::sample();
    let within = |scope: InstallScope, audience: AppAudience| {
        scope_reach_within_audience(&scope, &audience, &facts.members, &facts)
    };
    assert_eq!(
        within(group(&["alice", "bob"]), AppAudience::Workspace {}),
        Ok(())
    );
    let only_alice_bob = AppAudience::Members {
        usernames: names(&["alice", "bob"]),
    };
    assert_eq!(
        within(peer(&["alice", "bob"]), only_alice_bob.clone()),
        Ok(())
    );
    assert_eq!(
        within(group(&["alice", "carol"]), only_alice_bob),
        Err(AppsRefusal::ScopeOutsideAudience)
    );
    assert_eq!(
        within(peer(&["alice", "dave"]), AppAudience::Workspace {}),
        Err(AppsRefusal::ScopeOutsideAudience)
    );
}

#[test]
fn only_a_member_of_the_chat_installs_into_it_with_the_scoped_permission() {
    let scoped = holds(perms(&[Permission::AppInstallScoped]));
    for scope in [group(&["alice", "bob"]), peer(&["alice", "bob"])] {
        assert_eq!(may_install_at(&scope, &CHATS, "alice", &scoped), Ok(()));
        assert_eq!(
            may_install_at(&scope, &CHATS, "carol", &scoped),
            Err(AppsRefusal::ScopeNotSupported),
            "carol is not in {scope:?}"
        );
        assert_eq!(
            may_install_at(
                &scope,
                &CHATS,
                "alice",
                &holds(perms(&[Permission::AppInstall]))
            ),
            Err(AppsRefusal::PermissionRequired(
                Permission::AppInstallScoped
            ))
        );
        assert_eq!(
            may_install_at(&scope, &[ScopeKind::Workspace], "alice", &scoped),
            Err(AppsRefusal::ScopeNotSupported),
            "an app that does not list chats"
        );
    }
    assert_eq!(
        may_install_at(&peer(&["alice", "alice"]), &CHATS, "alice", &scoped),
        Err(AppsRefusal::ScopeNotSupported)
    );
}
