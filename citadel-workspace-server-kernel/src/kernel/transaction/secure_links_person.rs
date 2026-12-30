//! Taking one person out of every secure link: those they made go, and those made for them no
//! longer name them. The caller holds `LINKS_LOCK`, as in `secure_links_store`.

use super::BackendTransactionManager;
use crate::kernel::secure_links::records::LinkRecord;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::secure_links::LinkGrant;

/// `record` without `username`, or `None` when nobody is left to open it. Pure.
fn without_person(record: &LinkRecord, username: &str) -> Option<LinkRecord> {
    let mut next = record.clone();
    next.guests.retain(|guest| guest.user != username);
    next.grants.retain_mut(|grant| match grant {
        LinkGrant::Members(members) | LinkGrant::GroupSnapshot { members, .. } => {
            let named = members.iter().any(|member| member == username);
            members.retain(|member| member != username);
            !(named && members.is_empty())
        }
        LinkGrant::Roles(_)
        | LinkGrant::NodeViewers(_)
        | LinkGrant::Workspace
        | LinkGrant::BookingGuest { .. } => true,
    });
    (!next.grants.is_empty()).then_some(next)
}

impl<R: Ratchet + Send + Sync + 'static> BackendTransactionManager<R> {
    pub(crate) async fn forget_in_links(&self, username: &str) -> Result<(), NetworkError> {
        for hour in self.link_hours().await? {
            // Every link is in the bucket of the hour it expires in.
            for entry in self.link_bucket(hour).await? {
                let Some(record) = self.link_by_digest(&entry.digest).await? else {
                    continue;
                };
                let kept = without_person(&record, username);
                match kept.filter(|_| record.owner != username) {
                    None => self.remove_link(&record).await?,
                    Some(next) if next != record => self.update_link(&record, &next).await?,
                    Some(_) => {}
                }
            }
        }
        Ok(())
    }
}
