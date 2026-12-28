use super::super::roots_support::{agent, HOST};
use super::super::takeover::{NO_PEER, VALUES};
use super::super::unsent::tests::said;
use super::*;
use crate::kernel::conversations::command::{ack, AckKind};
use crate::kernel::conversations::engine_fake::chat;
use citadel_internal_service_types::LeaseHolder::InPageAgent;

const ALICE: u64 = 7;
const BOB: u64 = 8;

#[tokio::test]
async fn messages_are_counted_and_nothing_else_that_waits() {
    let browser = agent(InPageAgent).await;
    browser.has(ALICE, &[1]).await;
    browser.has(BOB, &[1]).await;
    let others = BTreeSet::from([ALICE, BOB, 9]);
    assert_eq!(unsent_in(&browser.accounts, &others).await, []);

    let queued = [
        chat("m1", "one"),
        chat("m2", "two"),
        ack(AckKind::Read, "m0", 1.0),
        b"not a command".to_vec(),
    ];
    for (id, what) in (1..).zip(queued) {
        let (key, row) = said(id, &what);
        let put = (browser.accounts).store_byte_map_value(ALICE, NO_PEER, VALUES, &key, row);
        let _none = put.await.unwrap();
    }
    let unsent = UnsentApart {
        cid: ALICE,
        server: HOST.to_string(),
        messages: 2,
    };
    assert_eq!(unsent_in(&browser.accounts, &others).await, [unsent]);
}
