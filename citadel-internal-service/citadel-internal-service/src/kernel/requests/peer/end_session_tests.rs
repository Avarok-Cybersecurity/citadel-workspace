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
    let refused = SdkDisconnect::Failed("link down".to_string());
    settling(refused, live, abandons).await
}

async fn settling(
    outcome: SdkDisconnect,
    live: &[Option<bool>],
    abandons: Result<(), String>,
) -> (SdkDisconnect, bool) {
    let fake = Fake {
        live: Mutex::new(live.to_vec()),
        abandons,
        abandoned: Mutex::new(false),
    };
    let outcome = settled(&fake, CID, outcome).await;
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

/// The protocol answers before it lets go of the session. Seen in between, it is let go here, and
/// the person is not told that the server does not know: it does.
#[tokio::test]
async fn one_the_server_confirmed_is_signed_out_there_too_however_long_it_is_held() {
    for (live, let_go_here) in [
        (vec![Some(false)], false),
        (vec![Some(true), Some(false)], true),
    ] {
        let (outcome, abandoned) = settling(SdkDisconnect::Answered, &live, Ok(())).await;
        assert!(matches!(outcome, SdkDisconnect::Succeeded), "{outcome:?}");
        assert_eq!(abandoned, let_go_here);
    }
}

/// An answer is no proof that it is gone.
#[tokio::test]
async fn one_that_was_confirmed_and_stays_up_is_a_failure() {
    let refused = Err("refused".to_string());
    let live = [Some(true), Some(true)];
    let (outcome, _) = settling(SdkDisconnect::Answered, &live, refused).await;
    let why = outcome.failure(SDK_DISCONNECT_TIMEOUT);
    assert!(why.is_some_and(|why| why.contains("refused")));
}

#[tokio::test(start_paused = true)]
async fn a_protocol_that_says_nothing_is_not_waited_for() {
    let began = tokio::time::Instant::now();
    let answer = asked(std::future::pending::<Result<(), NetworkError>>());
    assert!(answer.await.is_err());
    assert_eq!(began.elapsed(), SDK_DISCONNECT_TIMEOUT);
}
