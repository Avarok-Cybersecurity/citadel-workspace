use super::*;
use parking_lot::Mutex;

const CID: u64 = 7;

/// Answers from `live` in turn, and notes whether it was told to end the session.
struct Fake {
    live: Mutex<Vec<Option<bool>>>,
    abandons: Result<(), String>,
    abandoned: Mutex<bool>,
}

#[async_trait]
impl Sessions for Fake {
    async fn is_live(&self, _cid: u64) -> Option<bool> {
        self.live.lock().remove(0)
    }
    async fn abandon(&self, _cid: u64) -> Result<(), String> {
        *self.abandoned.lock() = true;
        self.abandons.clone()
    }
}

async fn after(live: &[Option<bool>], abandons: Result<(), String>) -> (SdkDisconnect, bool) {
    let fake = Fake {
        live: Mutex::new(live.to_vec()),
        abandons,
        abandoned: Mutex::new(false),
    };
    let still = "C2S session 7 still in protocol after disconnect".to_string();
    let outcome = settled(&fake, CID, SdkDisconnect::Failed(still)).await;
    let abandoned = *fake.abandoned.lock();
    (outcome, abandoned)
}

#[tokio::test]
async fn one_still_listed_while_it_ends_is_ended() {
    let (outcome, abandoned) = after(&[Some(false)], Ok(())).await;
    assert_eq!(outcome.failure(SDK_DISCONNECT_TIMEOUT), None);
    assert!(!abandoned);
}

#[tokio::test]
async fn one_that_is_up_is_ended_here() {
    let (outcome, abandoned) = after(&[Some(true), Some(false)], Ok(())).await;
    assert!(matches!(outcome, SdkDisconnect::EndedLocally(_)));
    assert_eq!(
        (outcome.failure(SDK_DISCONNECT_TIMEOUT), abandoned),
        (None, true)
    );
}

#[tokio::test]
async fn one_that_stays_up_is_a_failure() {
    let refused = || Err("refused".to_string());
    let (outcome, _) = after(&[Some(true), Some(true)], refused()).await;
    assert!(outcome
        .failure(SDK_DISCONNECT_TIMEOUT)
        .is_some_and(|why| why.contains("refused")));
    let (outcome, _) = after(&[None, None], refused()).await;
    assert!(
        outcome.failure(SDK_DISCONNECT_TIMEOUT).is_some(),
        "nobody could say"
    );
}
