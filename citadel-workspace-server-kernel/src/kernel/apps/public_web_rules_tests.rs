//! Who may grant any public web site (`net.host.public`).

use super::rules::*;
use super::rules_tests::request;
use super::test_facts::{caps, holds, perms};
use citadel_workspace_types::apps::Capability;
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::structs::Permission;

/// The public web is granted by its own permission: none of the others is enough, nor is what
/// provisioning holds, and it stands without `net.host`.
#[test]
fn the_public_web_is_granted_by_name_and_by_a_person() {
    let asks = [request(Capability::NetHostPublic, false)];
    let granted = caps(&[Capability::NetHostPublic]);
    let all_but: Vec<Permission> = Permission::ALL_VARIANTS
        .into_iter()
        .filter(|p| !matches!(p, Permission::AppInstallAllowPublicWeb | Permission::All))
        .collect();
    let refused = Err(AppsRefusal::CapabilityNotGrantable(
        Capability::NetHostPublic,
    ));
    let others = holds(perms(&all_but));
    assert_eq!(check_grant(&asks, &granted, &others, true), refused);
    let provisioned = check_grant(&asks, &granted, &provisioning_holds, true);
    assert_eq!(provisioned, refused);
    let holder = holds(perms(&[Permission::AppInstallAllowPublicWeb]));
    assert_eq!(check_grant(&asks, &granted, &holder, false), Ok(()));
}
