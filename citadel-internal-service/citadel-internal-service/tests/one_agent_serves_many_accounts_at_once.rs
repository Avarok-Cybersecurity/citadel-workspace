//! One agent, one page connection, three accounts signed in on it: two of one workspace server and
//! one of another. All of them are used at the same time, one signs out in the middle, and then
//! the same again with a second page connection attached to one account.

use crate::many_accounts_support::{
    account, all_at_once, make_contacts, open_chat, start_server, Tested,
};
use citadel_internal_service_test_common as common;
use common::pq::{spawn_agent, PASSWORD};
use common::pq_accounts::password_offer;
use common::pq_window::Window;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn one_agent_serves_many_accounts_at_once() -> Tested {
    common::setup_log();
    let (here, there) = (start_server("here"), start_server("there"));
    let agent = spawn_agent().await?;
    let mut page = Window::open(agent).await?;
    let one = account(&mut page, "here", here).await?;
    let two = account(&mut page, "here", here).await?;
    let three = account(&mut page, "there", there).await?;
    let (all, stay) = ([&one, &two, &three], [&one, &three]);
    let chat = Some((one.cid, two.cid));
    make_contacts(&mut page, one.cid, two.cid).await?;
    open_chat(&mut page, one.cid, two.cid).await?;

    all_at_once("together", &mut page, None, &all, chat, None).await?;
    all_at_once("one leaves", &mut page, None, &stay, None, Some(two.cid)).await?;

    let again = page
        .sign_in(two.addr, &two.name, &password_offer())
        .await??;
    assert_eq!(again, two.cid);
    open_chat(&mut page, one.cid, two.cid).await?;
    let mut second = Window::open(agent).await?;
    let (joined, _) = second.open_here_too(one.cid, Some(PASSWORD), None).await?;
    joined?;

    let both = Some(&mut second);
    all_at_once("on two pages", &mut page, both, &all, chat, None).await?;
    let both = Some(&mut second);
    let leaves = Some(two.cid);
    all_at_once("one leaves again", &mut page, both, &stay, None, leaves).await
}
