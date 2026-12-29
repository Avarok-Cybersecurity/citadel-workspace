//! What a pair's key exchange settled for the link it made ([`KexTerms`]).

use crate::proto::link::reattach::v3::p2p::seed::ResumeSeed;
use citadel_types::proto::StageOrders;

/// What each end proved at the key exchange: whether it signed its own stage, the order the
/// peer's signed stage asked for, and what this end resumes the link as, when both signed and the
/// peer is at reattach v3. Read once, by the launch, which agrees the order and offers resumption.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct KexTerms {
    pub(crate) own_signed: bool,
    pub(crate) peer: Option<StageOrders>,
    pub(crate) resume: Option<ResumeSeed>,
}
