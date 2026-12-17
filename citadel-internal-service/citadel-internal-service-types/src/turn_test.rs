//! "Test connection" for one of a workspace's own TURN servers (Workspace settings → Network):
//! the admin's agent asks the workspace server for that server's credentials, which it keeps to
//! itself, performs a real TURN Allocate on each of its URLs from this device, and reports what
//! it found. The report names URLs by position and transport only: no host, no credential.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum TurnTestTransport {
    Udp,
    Tcp,
    Tls,
}

/// One URL's Allocate.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct TurnTestAttempt {
    /// The URL's position in the server's list, from 0.
    pub url_index: u32,
    /// `None` for a URL the agent could not read.
    pub transport: Option<TurnTestTransport>,
    pub allocated: bool,
    pub elapsed_ms: u32,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct TurnTestResponse {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub server_id: String,
    /// The quickest successful Allocate; `None` when none succeeded.
    pub allocation_ms: Option<u32>,
    /// The transports at least one Allocate succeeded over, each once.
    pub reachable: Vec<TurnTestTransport>,
    pub attempts: Vec<TurnTestAttempt>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum TurnTestRefusal {
    /// This agent was started without the workspace protocol's relay encoding.
    NotConfigured,
    /// The session is not this connection's, or is not signed in.
    Session,
    /// An agent in a page cannot open TURN sockets.
    Unsupported,
    /// The workspace server gave no credentials: the account lacks `ManageNetwork`, the server
    /// does not exist, or the server did not answer. In the server's words where it gave some.
    NoCredentials { reason: String },
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct TurnTestFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub server_id: String,
    pub refusal: TurnTestRefusal,
}

/// The report's summary of its attempts: the quickest success, and each transport that worked.
pub fn summarize(attempts: &[TurnTestAttempt]) -> (Option<u32>, Vec<TurnTestTransport>) {
    let allocated = attempts.iter().filter(|a| a.allocated);
    let quickest = allocated.clone().map(|a| a.elapsed_ms).min();
    let mut reachable: Vec<TurnTestTransport> = allocated.filter_map(|a| a.transport).collect();
    reachable.sort();
    reachable.dedup();
    (quickest, reachable)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn attempt(i: u32, t: TurnTestTransport, ok: bool, ms: u32) -> TurnTestAttempt {
        TurnTestAttempt {
            url_index: i,
            transport: Some(t),
            allocated: ok,
            elapsed_ms: ms,
        }
    }

    #[test]
    fn the_summary_is_the_quickest_success_and_each_working_transport_once() {
        use TurnTestTransport::*;
        let attempts = [
            attempt(0, Udp, true, 40),
            attempt(1, Udp, true, 30),
            attempt(2, Tcp, false, 5),
            attempt(3, Tls, true, 90),
        ];
        assert_eq!(summarize(&attempts), (Some(30), vec![Udp, Tls]));
        assert_eq!(summarize(&[attempt(0, Tcp, false, 1)]), (None, vec![]));
    }
}
