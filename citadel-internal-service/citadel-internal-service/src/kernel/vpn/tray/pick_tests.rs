use super::super::test_support::{person, view, workspace};
use super::*;
use citadel_internal_service_types::vpn::VpnOfferedServer;

const ALICE: u64 = 3;
const BOB: u64 = 7;

fn signed_in(cid: u64, on: bool) -> SignedIn {
    SignedIn { cid, on }
}

#[test]
fn a_click_acts_on_the_account_whose_vpn_it_is_then_on_the_last_that_used_it() {
    let both = [signed_in(BOB, false), signed_in(ALICE, false)];
    let bob_on = [signed_in(ALICE, false), signed_in(BOB, true)];
    assert_eq!(account(&bob_on, None, Some(ALICE)), Acting::Account(BOB));
    assert_eq!(
        account(&bob_on, Some(ALICE), None),
        Acting::Account(ALICE),
        "whose tunnel runs"
    );
    assert_eq!(account(&both, None, Some(BOB)), Acting::Account(BOB));
    assert_eq!(account(&both, None, Some(99)), Acting::Account(ALICE));
    assert_eq!(account(&both, None, None), Acting::Account(ALICE));
}

#[test]
fn a_vpn_of_an_account_that_left_is_nobody_elses() {
    let alice = [signed_in(ALICE, true)];
    assert_eq!(account(&alice, Some(BOB), None), Acting::SignedOut);
    assert_eq!(account(&[], Some(BOB), None), Acting::SignedOut);
    assert_eq!(account(&[], None, Some(BOB)), Acting::Nobody);
}

#[test]
fn the_server_used_last_goes_before_the_workspaces_own_and_that_before_a_person() {
    let mut now = view(vec![workspace(1), workspace(2), person(8, true)]);
    now.workspace_agreed = true;
    now.settings.server = VpnServerChoice::WorkspaceServer { cid: 2 };
    assert_eq!(server(&now), Ok(now.settings.server));
    now.settings.server = VpnServerChoice::Person { cid: 8 };
    assert_eq!(server(&now), Ok(now.settings.server));
    // Offered no longer.
    now.settings.server = VpnServerChoice::Person { cid: 9 };
    assert_eq!(server(&now), Ok(VpnServerChoice::Automatic));
    now.offered = vec![person(8, true)];
    assert_eq!(server(&now), Ok(VpnServerChoice::Person { cid: 8 }));
}

#[test]
fn no_click_uses_what_nobody_agreed_to() {
    let mut now = view(vec![person(8, false)]);
    now.settings.server = VpnServerChoice::Person { cid: 8 };
    assert_eq!(server(&now), Err(VpnFailureReason::NoConsent));
    now.offered = vec![workspace(1)];
    now.settings.server = VpnServerChoice::WorkspaceServer { cid: 1 };
    assert_eq!(server(&now), Err(VpnFailureReason::NoConsent));
    now.workspace_agreed = true;
    now.offered[0].new_since_agreed = true;
    assert_eq!(server(&now), Err(VpnFailureReason::NoConsent));
    now.offered.clear();
    assert_eq!(server(&now), Err(VpnFailureReason::NotOffered));
}

#[test]
fn no_click_uses_a_server_whose_records_were_not_agreed_to() {
    let due = |row: VpnOfferedServer| VpnOfferedServer {
        records_due: Some(30),
        ..row
    };
    let asks = |cid| Err(VpnFailureReason::RecordsNotAgreed { cid, days: 30 });
    let mut now = view(vec![due(workspace(1)), due(person(8, true))]);
    now.workspace_agreed = true;
    for server_used_last in [
        VpnServerChoice::WorkspaceServer { cid: 1 },
        VpnServerChoice::Person { cid: 8 },
        VpnServerChoice::Automatic,
    ] {
        now.settings.server = server_used_last;
        assert_eq!(server(&now), asks(1), "{server_used_last:?}");
    }
    now.offered.push(person(9, true));
    assert_eq!(server(&now), Ok(VpnServerChoice::Person { cid: 9 }));
    now.offered = vec![due(person(8, false))];
    assert_eq!(server(&now), Err(VpnFailureReason::NoConsent));
}
