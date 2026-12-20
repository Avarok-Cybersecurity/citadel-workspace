//! An automatic install never signs anyone out: with accounts signed in it waits until a page is
//! connected to hand them back after the restart (updater/policy.rs), and installs once that page
//! has been left alone like any other. The engine end to end against the fakes in
//! tests/updater_fakes, whose mocks tests/updater_engine.rs justifies.

use crate::fakes;

use citadel_internal_service::updater::platform::{Method, Plan};
use citadel_internal_service::updater::policy::Trigger;
use fakes::*;

fn tarball_plan() -> Plan {
    Plan::Apply {
        asset: "citadel-agent-linux-x64.tar.gz",
        method: Method::Tarball,
    }
}

#[tokio::test]
async fn signed_in_accounts_wait_for_a_page_then_install_once_it_is_left_alone() {
    let world = World::new("agent-v0.9.0", tarball_plan(), "citadel-agent 0.9.0");
    world.engine.check().await;
    world.sign_in(2);

    world.engine.consider(Trigger::Idle).await.unwrap();
    assert!(
        world.installed().is_empty(),
        "restarted with accounts signed in and no page to hand them back"
    );

    world.windows.in_use();
    world.engine.consider(Trigger::Idle).await.unwrap();
    assert!(
        world.installed().is_empty(),
        "installed under a page in use"
    );

    world.windows.away();
    world.engine.consider(Trigger::Idle).await.unwrap();
    assert_eq!(world.installed().len(), 1);
}

#[tokio::test]
async fn with_nobody_signed_in_an_automatic_install_needs_no_page() {
    let world = World::new("agent-v0.9.0", tarball_plan(), "citadel-agent 0.9.0");
    world.engine.check().await;
    world.engine.consider(Trigger::Idle).await.unwrap();
    assert_eq!(world.installed().len(), 1);
}

#[tokio::test]
async fn the_user_installs_with_accounts_signed_in_and_no_page_reporting() {
    let world = World::new("agent-v0.9.0", tarball_plan(), "citadel-agent 0.9.0");
    world.engine.check().await;
    world.sign_in(1);
    world.engine.consider(Trigger::UserAsked).await.unwrap();
    assert_eq!(world.installed().len(), 1);
}
