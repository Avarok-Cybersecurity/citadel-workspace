//! Making a [`ConnectFailure`]: whether it may be retried is a private field, so none is made
//! without saying.

use crate::{AdmissionChallengeWire, ConnectFailure, FailureReason};
use uuid::Uuid;

impl ConnectFailure {
    /// A failure with no reason the UI acts on; `retryable` when asking again may be answered
    /// otherwise.
    pub fn new(cid: u64, request_id: Option<Uuid>, message: String, retryable: bool) -> Self {
        Self {
            cid,
            message,
            request_id,
            reason_code: None,
            admission_challenge: None,
            retryable: Some(retryable),
        }
    }

    pub fn because(self, reason_code: Option<FailureReason>) -> Self {
        Self {
            reason_code,
            ..self
        }
    }

    pub fn challenged(self, admission_challenge: Option<AdmissionChallengeWire>) -> Self {
        Self {
            admission_challenge,
            ..self
        }
    }

    /// Whether asking again may help. An older agent does not say, which is read as a refusal.
    pub fn may_retry(&self) -> bool {
        self.retryable.unwrap_or(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Control: read an absent answer as retryable and an older agent's refusal is asked forever.
    #[test]
    fn an_older_agents_failure_reads_as_a_refusal_and_this_ones_always_says() {
        let made = |retryable| ConnectFailure::new(1, None, "why".into(), retryable);
        for says in [true, false] {
            let sent = serde_json::to_value(made(says)).unwrap();
            assert_eq!(sent["retryable"], says);
            let read: ConnectFailure = serde_json::from_value(sent).unwrap();
            assert_eq!(read.may_retry(), says);
        }
        let mut older = serde_json::to_value(made(true)).unwrap();
        older.as_object_mut().unwrap().remove("retryable").unwrap();
        let read: ConnectFailure = serde_json::from_value(older).unwrap();
        assert!(!read.may_retry());
    }
}
