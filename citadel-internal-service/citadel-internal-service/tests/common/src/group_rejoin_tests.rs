use super::*;
use citadel_internal_service_types::DisconnectNotification;

fn about(cid: u64) -> InternalServiceResponse {
    InternalServiceResponse::DisconnectNotification(DisconnectNotification {
        cid,
        peer_cid: None,
        request_id: None,
        ended_locally: None,
    })
}

fn cid_of(r: &InternalServiceResponse) -> u64 {
    match r {
        InternalServiceResponse::DisconnectNotification(n) => n.cid,
        other => panic!("not one of this test's: {other:?}"),
    }
}

#[tokio::test]
async fn what_came_before_an_answer_is_still_to_be_read() {
    const ANSWER: u64 = 3;
    let (tx, rx) = unbounded_channel();
    for cid in [1, 2, ANSWER, 4] {
        tx.send(about(cid)).unwrap();
    }
    let (answer, mut rest) = answer_and_the_rest(rx, "the answer", |r| cid_of(r) == ANSWER).await;
    assert_eq!(cid_of(&answer), ANSWER);
    tx.send(about(5)).unwrap();
    drop(tx);
    let mut read = vec![];
    while let Some(r) = rest.recv().await {
        read.push(cid_of(&r));
    }
    assert_eq!(read, [1, 2, 4, 5]);
}
