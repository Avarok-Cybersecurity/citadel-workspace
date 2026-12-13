//! Waiting on the server's answer to a window's proof (proof.rs), and what its silence means.

use crate::kernel::reconnect::heal::Heal;
use citadel_io::time::timeout;
use citadel_proto::auth::KEY_PRESENCE_WINDOW;
use citadel_sdk::prelude::NetworkError;
use std::time::Duration;

#[cfg(test)]
#[path = "proof_answer_tests.rs"]
mod tests;

/// The server's answer, the touch of a key aside: two round trips and the password's hashing.
pub(super) const SERVER_ANSWER: Duration = Duration::from_secs(25);

pub(super) enum Unjudged {
    Refused(NetworkError),
    NoAnswer,
    /// The protocol began healing the link while the server was asked.
    LinkDown,
}

/// The server's answer to `step_up`, given the time a touch of the key takes when one was asked
/// for. A heal beginning meanwhile means nobody will answer: the link is down, said at once.
pub(super) async fn server_answer<T>(
    heal: &Heal,
    step_up: impl std::future::Future<Output = Result<T, NetworkError>>,
    key_asked: impl Fn() -> bool,
) -> Result<T, Unjudged> {
    tokio::pin!(step_up);
    let answered = heal
        .unless_begun(async {
            match timeout(SERVER_ANSWER, &mut step_up).await {
                Err(_) if key_asked() => {
                    timeout(KEY_PRESENCE_WINDOW + SERVER_ANSWER, &mut step_up).await
                }
                answered => answered,
            }
        })
        .await
        .ok_or(Unjudged::LinkDown)?;
    answered
        .map_err(|_| Unjudged::NoAnswer)?
        .map_err(Unjudged::Refused)
}
