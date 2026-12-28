//! A device that was removed from the account is added again on an agent that does not know whose
//! program connects: the page that has a copy of the account signs for it on each connection, so
//! after a reload the pairing takes the leftover's place, and the conversations stay.

use crate::a_leftover_copy_is_paired_again::{chat, handle, writes};
use crate::handover::following::{export, leads, Browser, TTL_MS};
use crate::handover::shows::{asks, shows};
use crate::handover::Done;
use crate::held_account::{agent, lent_to};
use crate::identity::p2p::End;
use crate::pairing::{grant, join, paired, revoke};
use crate::support::temp_store;
use citadel_internal_service_test_common::browser_caller::PageTcp;
use citadel_internal_service_test_common::group_rejoin::sign_out;
use citadel_internal_service_test_common::pq::{spawn_server, username, Server, PASSWORD};
use citadel_internal_service_test_common::pq_accounts::password_offer;
use citadel_internal_service_test_common::pq_window::Window;
use citadel_internal_service_test_common::setup_log;
use citadel_internal_service_types::InternalServiceResponse;
use std::collections::BTreeSet;

/// Nobody: what is written to them is kept, and never sent.
const PEER: u64 = 4242;

#[tokio::test(flavor = "multi_thread")]
async fn revoked_and_paired_again_after_a_reload_it_keeps_its_conversations() -> Done {
    setup_log();
    let at = spawn_server(Server::PostQuantum);
    let one = agent::<PageTcp>(&temp_store()).await?;
    let two = agent::<PageTcp<false>>(&temp_store()).await?;
    let name = username("again");
    let mut first = Window::open(one).await?;
    first.register(at, &name, PASSWORD).await??;
    let cid = first.sign_in(at, &name, &password_offer()).await??;
    let (mut first, mut phone, old) = paired(first, cid, two).await?;
    let browser = Browser::new().await?;
    let _writes = asks(&mut phone, leads()).await?;
    let copy = asks(&mut phone, export(Some(TTL_MS))).await?;
    let InternalServiceResponse::AccountRecordsExported(copy) = copy else {
        return Err(format!("no copy: {copy:?}").into());
    };
    let _written = browser.follows(copy.records).await?;
    let mut phone = handle(phone, cid);
    writes(&mut phone, PEER, "kept").await?;
    sign_out(&phone.0, &mut phone.1, cid).await?;
    revoke(&mut first, cid, &old).await?;

    let (first, refused) = grant(first, cid, two).await?;
    let refused = join(refused).await?.err().ok_or("joined, nothing shown")?;
    assert!(refused.contains("Reload the page"), "{refused}");

    let (_first, mut granted) = grant(first, cid, two).await?;
    let mut page = Window::over(granted.phone.sink, granted.phone.stream);
    assert_eq!(shows(&mut page, &browser).await?, BTreeSet::from([cid]));
    granted.phone = End {
        sink: page.sink,
        stream: page.stream,
        cid: 0,
    };
    let mut page = join(granted).await??;
    assert_eq!(lent_to(&mut page).await?, BTreeSet::from([cid]));
    assert_eq!(chat(&mut handle(page, cid), PEER).await?, ["kept"]);
    Ok(())
}
