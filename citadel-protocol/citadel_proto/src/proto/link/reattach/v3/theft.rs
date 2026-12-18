//! What a detected theft takes, and the port it is written through (Q10). The link layer decides;
//! the account manager stores (SBIO), so the decision is tested without storage.

use crate::proto::node_result::ResumeTheftSuspected;
use citadel_crypt::ratchets::Ratchet;
use citadel_user::account_manager::AccountManager;
use citadel_user::auth::pq::resume::{CredentialFingerprint, TheftRevocation};
use citadel_user::device_cert::DeviceId;
use citadel_user::misc::AccountError;

/// Where a theft is recorded against the account.
pub(crate) trait TheftRecorder {
    async fn record_theft(&self, cid: u64, revocation: TheftRevocation)
        -> Result<(), AccountError>;
}

impl<R: Ratchet, Fcm: Ratchet> TheftRecorder for AccountManager<R, Fcm> {
    async fn record_theft(
        &self,
        cid: u64,
        revocation: TheftRevocation,
    ) -> Result<(), AccountError> {
        AccountManager::record_theft(self, cid, revocation).await
    }
}

/// What the stolen session's device loses: the resume credential it holds, or, holding none,
/// sign-in without the account's factors.
pub(crate) fn revocation(
    credential: Option<CredentialFingerprint>,
    device: DeviceId,
) -> TheftRevocation {
    match credential {
        Some(fpr) => TheftRevocation::Credential(fpr),
        None => TheftRevocation::FullFactors(device),
    }
}

/// Records the theft of `device`'s session of account `cid`.
pub(crate) async fn revoke(
    recorder: &impl TheftRecorder,
    cid: u64,
    device: DeviceId,
    credential: Option<CredentialFingerprint>,
) -> Result<TheftRevocation, AccountError> {
    let taken = revocation(credential, device);
    recorder.record_theft(cid, taken).await?;
    Ok(taken)
}

/// Where a detected theft is acted on besides the account: the link it ends, and whoever is told.
pub(crate) trait TheftSink {
    /// Ends the stolen link on every path.
    fn end(&self);
    /// Tells the responder's application.
    fn report(&self, theft: ResumeTheftSuspected);
}

/// A second holder of `device`'s keys resumed account `cid`'s link: it ends first, so nothing
/// more is carried for either holder, then what the device resumes with is revoked, then the
/// application is told. A revocation that could not be recorded is reported as `None`.
pub(crate) async fn stolen(
    recorder: &impl TheftRecorder,
    sink: &impl TheftSink,
    cid: u64,
    device: DeviceId,
    credential: Option<CredentialFingerprint>,
) {
    sink.end();
    let revoked = revoke(recorder, cid, device, credential)
        .await
        .inspect_err(|err| {
            log::error!(target: "citadel", "Account {cid}'s resume theft could not be recorded: {err}");
        })
        .ok();
    sink.report(ResumeTheftSuspected {
        cid,
        device,
        revoked,
    });
}

#[cfg(test)]
#[path = "theft_tests.rs"]
mod stolen_tests;

#[cfg(test)]
mod tests {
    //! The port is a fake here, justified: it is the storage boundary, and the account manager's
    //! side is `citadel_user/tests/primary.rs::a_recorded_theft_reaches_the_servers_account`.
    //! Control: return `FullFactors` whatever the session holds → the first assertion fails.
    use super::*;
    use std::sync::Mutex;

    #[derive(Default)]
    struct Recorded(Mutex<Vec<(u64, TheftRevocation)>>);

    impl TheftRecorder for Recorded {
        async fn record_theft(
            &self,
            cid: u64,
            revocation: TheftRevocation,
        ) -> Result<(), AccountError> {
            self.0.lock().unwrap().push((cid, revocation));
            Ok(())
        }
    }

    #[citadel_io::tokio::test]
    async fn a_theft_revokes_the_credential_or_else_marks_the_device() {
        let recorded = Recorded::default();
        let device = [6; 16];
        let with = revoke(&recorded, 42, device, Some([8; 32])).await.unwrap();
        assert_eq!(with, TheftRevocation::Credential([8; 32]));
        let without = revoke(&recorded, 42, device, None).await.unwrap();
        assert_eq!(without, TheftRevocation::FullFactors(device));
        assert_eq!(*recorded.0.lock().unwrap(), vec![(42, with), (42, without)]);
    }
}
