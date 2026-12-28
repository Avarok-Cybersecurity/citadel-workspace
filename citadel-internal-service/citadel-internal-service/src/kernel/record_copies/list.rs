//! The rows: one for each connection and outcome, latest last. Lent and taken are kept apart from
//! refusals, so a program that is refused over and over pushes no copy out of the list. Pure.

use citadel_internal_service_types::{RecordCopies, RecordCopy, RecordCopyOutcome};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Of each kind: copies, and refusals.
pub(crate) const KEPT: usize = 50;
const USER_AGENT_CHARS: usize = 256;
/// A copy is renewed every few seconds; when it last was is saved this often.
const SAVED_EVERY_MS: u64 = 60_000;

/// What a connection's handshake said of it.
#[derive(Clone, Debug, Default)]
pub(crate) struct Asker {
    pub origin: Option<String>,
    pub user_agent: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Row {
    copy: RecordCopy,
    /// The connection, while this process runs; a row from before a restart is not gone on with.
    #[serde(skip)]
    conn: Option<Uuid>,
    #[serde(skip)]
    saved_ms: u64,
}

#[derive(Serialize, Deserialize, Debug)]
pub(crate) struct List {
    since_ms: u64,
    rows: Vec<Row>,
}

pub(crate) struct Noted<'a> {
    pub new_row: Option<&'a RecordCopy>,
    pub save: bool,
}

fn refused(outcome: &RecordCopyOutcome) -> bool {
    matches!(outcome, RecordCopyOutcome::Refused { .. })
}

impl List {
    pub(crate) fn since(now_ms: u64) -> Self {
        Self {
            since_ms: now_ms,
            rows: Vec::new(),
        }
    }

    pub(crate) fn encode(&self) -> Result<Vec<u8>, String> {
        serde_json::to_vec(self).map_err(|err| err.to_string())
    }

    pub(crate) fn decode(bytes: &[u8]) -> Result<Self, String> {
        serde_json::from_slice(bytes).map_err(|err| err.to_string())
    }

    pub(crate) fn note(
        &mut self,
        conn: Uuid,
        asker: Asker,
        outcome: RecordCopyOutcome,
        now_ms: u64,
    ) -> Noted<'_> {
        let same = |row: &Row| row.conn == Some(conn) && row.copy.outcome == outcome;
        if let Some(at) = self.rows.iter().position(same) {
            let mut row = self.rows.remove(at);
            row.copy.last_ms = now_ms;
            let save = now_ms.saturating_sub(row.saved_ms) >= SAVED_EVERY_MS;
            if save {
                row.saved_ms = now_ms;
            }
            self.rows.push(row);
            return Noted {
                new_row: None,
                save,
            };
        }
        let kind = refused(&outcome);
        let of_the_kind = |row: &Row| refused(&row.copy.outcome) == kind;
        if self.rows.iter().filter(|row| of_the_kind(row)).count() >= KEPT {
            if let Some(oldest) = self.rows.iter().position(of_the_kind) {
                let _gone = self.rows.remove(oldest);
            }
        }
        let user_agent = asker.user_agent.map(|said| plain(&said));
        self.rows.push(Row {
            copy: RecordCopy {
                origin: asker.origin,
                user_agent,
                outcome,
                first_ms: now_ms,
                last_ms: now_ms,
            },
            conn: Some(conn),
            saved_ms: now_ms,
        });
        Noted {
            new_row: self.rows.last().map(|row| &row.copy),
            save: true,
        }
    }

    pub(crate) fn shown(&self, request_id: Uuid) -> RecordCopies {
        RecordCopies {
            cid: 0,
            since_ms: self.since_ms,
            copies: self.rows.iter().rev().map(|row| row.copy.clone()).collect(),
            request_id: Some(request_id),
        }
    }
}

/// What a program said of itself, cut short and on one line: it is shown and logged as it came.
fn plain(said: &str) -> String {
    said.chars()
        .filter(|c| !c.is_control())
        .take(USER_AGENT_CHARS)
        .collect()
}
