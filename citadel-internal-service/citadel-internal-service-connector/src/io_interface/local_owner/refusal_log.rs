//! One line per kind of refusal at once, then at most one a minute with the count, so a program
//! that keeps trying cannot fill the log.

use super::{Connection, Protocol, Refusal};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::mem::{discriminant, Discriminant};
use std::time::{Duration, Instant};

/// Printed by the shipped agent (citadel-workspace-internal-service/src/log_setup.rs).
pub const OWNER_LOG_TARGET: &str = "citadel::connection_owner";
const EVERY: Duration = Duration::from_secs(60);

/// Protocol and reason: a handful of kinds, so the map cannot grow with the refusals.
type Kind = (Protocol, Discriminant<Refusal>);

struct Written {
    at: Instant,
    since: u64,
}

#[derive(Default)]
pub(super) struct RefusalLog(Mutex<HashMap<Kind, Written>>);

impl RefusalLog {
    /// `Some(how many like it went unwritten)` when this one is written.
    fn due(&self, protocol: Protocol, refusal: &Refusal, now: Instant) -> Option<u64> {
        let mut kinds = self.0.lock();
        match kinds.get_mut(&(protocol, discriminant(refusal))) {
            None => {
                let first = Written { at: now, since: 0 };
                kinds.insert((protocol, discriminant(refusal)), first);
                Some(0)
            }
            Some(last) if now.duration_since(last.at) >= EVERY => {
                last.at = now;
                Some(std::mem::take(&mut last.since))
            }
            Some(last) => {
                last.since += 1;
                None
            }
        }
    }

    pub(super) fn write(&self, connection: &Connection, refusal: &Refusal) {
        let Some(unwritten) = self.due(connection.protocol, refusal, Instant::now()) else {
            return;
        };
        let said = line(
            connection.protocol,
            connection.client.port,
            refusal,
            unwritten,
        );
        log::warn!(target: OWNER_LOG_TARGET, "{said}");
    }
}

/// A caller that had gone was not turned away, so its line does not say REFUSED.
fn line(protocol: Protocol, port: u16, refusal: &Refusal, unwritten: u64) -> String {
    let way = match protocol {
        Protocol::Tcp => "WebSocket",
        Protocol::Udp => "WebTransport",
    };
    let what = match refusal {
        Refusal::Gone => "connection not served",
        _ => "connection REFUSED",
    };
    format!(
        "Local {way} {what}: {refusal}. It came from port {port}. {unwritten} more like it since \
         the last line."
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_program_that_keeps_trying_gets_one_line_a_minute() {
        let log = RefusalLog::default();
        let start = Instant::now();
        let refused = Refusal::OtherUser(1001);
        assert_eq!(log.due(Protocol::Tcp, &refused, start), Some(0));
        for ms in 1..10_000 {
            let now = start + Duration::from_millis(ms);
            // Another user id is the same kind: ids must not buy more lines.
            assert_eq!(
                log.due(Protocol::Tcp, &Refusal::OtherUser(ms as u32), now),
                None
            );
        }
        assert_eq!(log.due(Protocol::Tcp, &refused, start + EVERY), Some(9_999));
        assert_eq!(log.0.lock().len(), 1);
    }

    #[test]
    fn a_different_reason_is_written_at_once() {
        let log = RefusalLog::default();
        let now = Instant::now();
        assert!(log
            .due(Protocol::Tcp, &Refusal::OtherUser(1), now)
            .is_some());
        assert!(log.due(Protocol::Tcp, &Refusal::NotFound, now).is_some());
        assert!(log.due(Protocol::Udp, &Refusal::NotFound, now).is_some());
    }

    /// two-users.sh reads a refusal by this word.
    #[test]
    fn a_caller_that_had_gone_is_not_called_refused() {
        let said = |refusal| line(Protocol::Tcp, 49452, &refusal, 0);
        let refused = said(Refusal::NotFound);
        assert!(
            refused.contains("Local WebSocket connection REFUSED: "),
            "{refused}"
        );
        assert!(refused.contains("49452"), "{refused}");
        let gone = said(Refusal::Gone);
        assert!(gone.contains("49452"), "{gone}");
        assert!(!gone.contains("REFUSED"), "{gone}");
        assert!(gone.contains("had closed"), "{gone}");
        assert!(!gone.contains("another user"), "{gone}");
    }
}
