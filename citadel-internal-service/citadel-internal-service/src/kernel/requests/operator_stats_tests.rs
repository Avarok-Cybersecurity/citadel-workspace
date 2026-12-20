//! The operator gate (operator_stats.rs `answer`): who gets `NotAvailable`, and that the port is
//! asked only for a page's real read, never for a probe or a refused request.

use super::*;
use async_trait::async_trait;
use parking_lot::Mutex;

/// A port that records what it was asked and answers each read with a fixed body.
#[derive(Default)]
struct Recorded(Mutex<Vec<OperatorRead>>);

#[async_trait]
impl OperatorReads for Recorded {
    async fn read(&self, read: OperatorRead) -> Result<OperatorAnswer, OperatorStatsRefusal> {
        self.0.lock().push(read);
        Ok(OperatorAnswer {
            status: 200,
            body: format!("{{\"read\":\"{read:?}\"}}"),
        })
    }
}

fn port() -> (Arc<Recorded>, Arc<dyn OperatorReads>) {
    let recorded = Arc::new(Recorded::default());
    (recorded.clone(), recorded)
}

const ACTIONS: [OperatorStatsAction; 3] = [
    OperatorStatsAction::Probe,
    OperatorStatsAction::Snapshot,
    OperatorStatsAction::FetchNew,
];

#[tokio::test]
async fn an_agent_without_the_key_is_not_available_for_anything() {
    for action in ACTIONS {
        let answered = answer(None, true, action).await;
        assert_eq!(
            answered,
            Err(OperatorStatsRefusal::NotAvailable),
            "{action:?}"
        );
    }
}

#[tokio::test]
async fn a_native_client_is_refused_and_the_key_is_never_used() {
    let (recorded, port) = port();
    for action in ACTIONS {
        let answered = answer(Some(&port), false, action).await;
        assert_eq!(
            answered,
            Err(OperatorStatsRefusal::NotAvailable),
            "{action:?}"
        );
    }
    assert!(recorded.0.lock().is_empty());
}

#[tokio::test]
async fn a_probe_is_answered_here_without_a_read() {
    let (recorded, port) = port();
    let answered = answer(Some(&port), true, OperatorStatsAction::Probe).await;
    assert_eq!(
        answered,
        Ok(OperatorAnswer {
            status: 200,
            body: String::new()
        })
    );
    assert!(recorded.0.lock().is_empty());
}

#[tokio::test]
async fn a_page_with_the_key_reads_through_the_port_and_gets_its_answer() {
    let (recorded, port) = port();
    let snapshot = answer(Some(&port), true, OperatorStatsAction::Snapshot).await;
    let live = answer(Some(&port), true, OperatorStatsAction::FetchNew).await;
    assert_eq!(snapshot.unwrap().body, r#"{"read":"Snapshot"}"#);
    assert_eq!(live.unwrap().body, r#"{"read":"FetchNew"}"#);
    assert_eq!(
        *recorded.0.lock(),
        vec![OperatorRead::Snapshot, OperatorRead::FetchNew]
    );
}

#[test]
fn the_response_names_the_request_and_action_and_carries_only_status_and_body() {
    let id = Uuid::new_v4();
    let ok = response(
        id,
        OperatorStatsAction::Snapshot,
        Ok(OperatorAnswer {
            status: 429,
            body: "{}".to_string(),
        }),
    );
    let wire = serde_json::to_value(&ok).unwrap();
    let fields = wire["OperatorStatsResponse"].as_object().unwrap();
    let mut names: Vec<&str> = fields.keys().map(String::as_str).collect();
    names.sort_unstable();
    assert_eq!(names, ["action", "body", "cid", "request_id", "status"]);
    let refused = response(
        id,
        OperatorStatsAction::FetchNew,
        Err(OperatorStatsRefusal::Unreachable),
    );
    assert!(matches!(
        refused,
        InternalServiceResponse::OperatorStatsFailure(OperatorStatsFailure {
            refusal: OperatorStatsRefusal::Unreachable,
            ..
        })
    ));
}
