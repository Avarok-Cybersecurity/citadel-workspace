//! The account manager's record of a resumed session stolen from one device (reattach v3, Q10),
//! written under the same lock as the account's sign-in record.

use super::AccountManager;
use crate::auth::pq::resume::TheftRevocation;
use crate::device_cert::DeviceId;
use crate::misc::AccountError;
use citadel_crypt::ratchets::Ratchet;

impl<R: Ratchet, Fcm: Ratchet> AccountManager<R, Fcm> {
    /// Server side: a session of account `cid` was resumed by a thief. Takes `revocation` from
    /// that one device and saves the account, under the record lock.
    pub async fn record_theft(
        &self,
        cid: u64,
        revocation: TheftRevocation,
    ) -> Result<(), AccountError> {
        let _guard = self.pq_record_lock.lock().await;
        let cnac = self.load(cid).await?;
        cnac.record_theft(revocation);
        self.persistence_handler.save_cnac(&cnac).await
    }

    /// Server side: `device` of account `cid` signed in with the account's factors, so a mark a
    /// theft left on it has done its work. Saves only when there was one.
    pub async fn signed_in_with_factors(
        &self,
        cid: u64,
        device: &DeviceId,
    ) -> Result<(), AccountError> {
        let _guard = self.pq_record_lock.lock().await;
        let cnac = self.load(cid).await?;
        if cnac.clear_full_factors(device) {
            self.persistence_handler.save_cnac(&cnac).await?;
        }
        Ok(())
    }
}
