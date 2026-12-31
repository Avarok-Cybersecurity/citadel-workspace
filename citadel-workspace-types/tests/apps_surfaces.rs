//! Where an app appears: each surface is drawn at the scopes that have such a place, and an
//! installer's choice keeps a strict subset of the declared surfaces, or nothing.

use citadel_workspace_types::apps::ScopeKind as K;
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_surfaces::{chosen_surfaces, AppSurface as S};

#[test]
fn each_surface_is_drawn_where_its_place_is() {
    let all = [
        K::Workspace,
        K::Node,
        K::NodeTree,
        K::Users,
        K::SelfOnly,
        K::GroupChat,
        K::PeerChat,
    ];
    let at = |s: S| {
        all.iter()
            .filter(|k| s.drawn_at(k))
            .cloned()
            .collect::<Vec<_>>()
    };
    assert_eq!(at(S::NodePage), [K::Workspace, K::Node, K::NodeTree]);
    for s in [S::NodeTab, S::SidePanel, S::TopBar] {
        assert_eq!(
            at(s),
            [
                K::Workspace,
                K::Node,
                K::NodeTree,
                K::SelfOnly,
                K::GroupChat,
                K::PeerChat
            ],
            "{s:?}"
        );
    }
    assert_eq!(at(S::ChatCard), [K::SelfOnly, K::GroupChat, K::PeerChat]);
    assert_eq!(at(S::MdZone).len(), all.len());
    // A desktop is a member's own: named people's and one person's installs reach it, a chat's do not.
    assert_eq!(
        at(S::DesktopWindow),
        [K::Workspace, K::Node, K::NodeTree, K::Users, K::SelfOnly]
    );
}

#[test]
fn no_choice_and_every_surface_keep_nothing() {
    let declared = [S::NodeTab, S::SidePanel, S::TopBar];
    assert_eq!(chosen_surfaces(&declared, None), Ok(None));
    assert_eq!(
        chosen_surfaces(&declared, Some(&[S::TopBar, S::NodeTab, S::SidePanel])),
        Ok(None)
    );
}

#[test]
fn a_subset_is_kept_in_the_manifests_order_once_each() {
    let declared = [S::NodeTab, S::SidePanel, S::TopBar];
    assert_eq!(
        chosen_surfaces(&declared, Some(&[S::TopBar, S::NodeTab, S::TopBar])),
        Ok(Some(vec![S::NodeTab, S::TopBar]))
    );
}

#[test]
fn turning_on_nothing_or_an_undeclared_surface_is_refused() {
    let declared = [S::NodeTab, S::SidePanel];
    assert_eq!(
        chosen_surfaces(&declared, Some(&[])),
        Err(AppsRefusal::NoSurfaceChosen)
    );
    assert_eq!(
        chosen_surfaces(&declared, Some(&[S::NodeTab, S::ChatCard])),
        Err(AppsRefusal::SurfaceNotDeclared(S::ChatCard))
    );
}
