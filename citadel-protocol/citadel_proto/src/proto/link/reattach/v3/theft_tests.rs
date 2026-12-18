//! B2/B8's consequences, at the port: a theft ends the link before anything else, revokes the
//! credential the device resumes with, and tells the application what was revoked. The ports are
//! fakes, justified: they are the storage and the session's I/O, and the admission that decides
//! theft is `admission_tests` (a new proof over a consumed link, one two links back).
//!
//! Controls: drop `sink.end()` → the order assertion fails; report `revoked: None` → the event
//! assertion fails.

use super::*;
use std::sync::Mutex;

#[derive(Default)]
struct Seen(Mutex<Vec<String>>);

impl TheftRecorder for Seen {
    async fn record_theft(
        &self,
        cid: u64,
        revocation: TheftRevocation,
    ) -> Result<(), AccountError> {
        self.0
            .lock()
            .unwrap()
            .push(format!("record {cid} {revocation:?}"));
        Ok(())
    }
}

impl TheftSink for Seen {
    fn end(&self) {
        self.0.lock().unwrap().push("end".into());
    }

    fn report(&self, theft: ResumeTheftSuspected) {
        self.0
            .lock()
            .unwrap()
            .push(format!("report {:?}", theft.revoked));
    }
}

#[citadel_io::tokio::test]
async fn a_theft_ends_the_link_then_revokes_then_reports() {
    let seen = Seen::default();
    stolen(&seen, &seen, 42, [6; 16], Some([8; 32])).await;
    let revoked = TheftRevocation::Credential([8; 32]);
    assert_eq!(
        *seen.0.lock().unwrap(),
        vec![
            "end".to_string(),
            format!("record 42 {revoked:?}"),
            format!("report {:?}", Some(revoked)),
        ]
    );
}
