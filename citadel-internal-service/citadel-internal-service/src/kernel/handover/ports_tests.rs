//! Which accounts an agent hands over: its own (personal) ones, never a server's records.

use super::accounts_of_this_device;
use citadel_sdk::prelude::CNACMetadata;

fn account(cid: u64, is_personal: bool) -> CNACMetadata {
    CNACMetadata {
        cid,
        username: format!("user{cid}"),
        full_name: String::new(),
        is_personal,
        creation_date: String::new(),
    }
}

#[test]
fn an_agent_hands_over_its_own_accounts_and_no_server_records() {
    let held = [account(7, true), account(8, false), account(9, true)];
    assert_eq!(accounts_of_this_device(&held), vec![7, 9]);
}
