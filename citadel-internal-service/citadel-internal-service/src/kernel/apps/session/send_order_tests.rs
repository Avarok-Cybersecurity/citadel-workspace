//! The order sends leave in, with the tasks that carry them run in the worst order there is: the
//! last one first.

use super::SendOrder;
use citadel_internal_service_types::InternalServiceRequest;
use parking_lot::Mutex;
use std::sync::Arc;
use tokio::sync::oneshot;
use uuid::Uuid;

fn send(session: u32) -> InternalServiceRequest {
    InternalServiceRequest::AppSessionSend {
        request_id: Uuid::nil(),
        cid: 1,
        install_id: "install".into(),
        session,
        body: Vec::new(),
    }
}

#[tokio::test]
async fn sends_leave_in_the_order_they_arrived_whichever_task_runs_first() {
    let (order, window) = (SendOrder::default(), Uuid::new_v4());
    let left = Arc::new(Mutex::new(Vec::new()));
    let turns: Vec<_> = (0..50).map(|_| order.arrived(window, &send(7))).collect();
    let mut tasks = Vec::new();
    for (n, turn) in turns.into_iter().enumerate().rev() {
        let left = left.clone();
        tasks.push(tokio::spawn(async move {
            let _mine = turn.comes().await;
            tokio::task::yield_now().await;
            left.lock().push(n);
        }));
        tokio::task::yield_now().await;
    }
    for task in tasks {
        task.await.unwrap();
    }
    assert_eq!(*left.lock(), (0..50).collect::<Vec<_>>());
}

#[tokio::test]
async fn another_session_another_window_and_any_other_request_wait_for_nothing() {
    let (order, window) = (SendOrder::default(), Uuid::new_v4());
    let (release, held) = oneshot::channel::<()>();
    let first = order.arrived(window, &send(7));
    let stuck = tokio::spawn(async move {
        let _mine = first.comes().await;
        held.await.unwrap();
    });
    let close = InternalServiceRequest::AppSessionClose {
        request_id: Uuid::nil(),
        cid: 1,
        install_id: "install".into(),
        session: 7,
    };
    order.arrived(window, &send(8)).comes().await;
    order.arrived(Uuid::new_v4(), &send(7)).comes().await;
    order.arrived(window, &close).comes().await;
    release.send(()).unwrap();
    stuck.await.unwrap();
}

#[tokio::test]
async fn a_line_that_is_over_is_forgotten() {
    let order = SendOrder::default();
    for session in 0..100 {
        order.arrived(Uuid::new_v4(), &send(session)).comes().await;
    }
    assert!(order.last.lock().len() <= 1);
}
