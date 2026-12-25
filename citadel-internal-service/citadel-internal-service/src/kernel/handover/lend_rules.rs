//! What the installed agent refuses to send, decided from the request alone, before anything is
//! read or stopped for it. Pure.

use super::lease::lasting;
use super::take_rules::Refused;
use citadel_internal_service_types::{
    HandoverRefusalDetail, InternalServiceRequest, LeaseHolder, LeaseIntent,
};

/// Whether this system lets the agent tell that a connection is this user's own program. Where it
/// cannot, another user of the computer could ask for the records.
pub(crate) const OWNER_CHECKED: bool = !cfg!(windows);

/// `request` as the installed agent answers it: the asker does not end its lease, nor keep it going
/// for ever (lease.rs `lasting`).
pub(crate) fn with_a_lasting_lease(mut request: InternalServiceRequest) -> InternalServiceRequest {
    match &mut request {
        InternalServiceRequest::ExportAccountRecords {
            renew_lease_for_ms: Some(ms),
            ..
        }
        | InternalServiceRequest::ImportAccountRecords {
            lease: LeaseIntent::TakeLease { ttl_ms: ms },
            ..
        } => *ms = lasting(*ms),
        _ => {}
    }
    request
}

/// Why agent `me` does not answer the export `request`; `None` when it does, and for any other.
pub(crate) fn refused_export(
    me: LeaseHolder,
    owner_checked: bool,
    request: &InternalServiceRequest,
) -> Option<Refused> {
    let InternalServiceRequest::ExportAccountRecords {
        renew_lease_for_ms,
        with_file_keys,
        ..
    } = request
    else {
        return None;
    };
    if me != LeaseHolder::InstalledAgent {
        return None;
    }
    let (detail, message) = if !owner_checked {
        (
            HandoverRefusalDetail::NotOnThisSystem,
            "the agent keeps its accounts to itself on this system: it cannot tell yet which user \
             a connection comes from",
        )
    } else if renew_lease_for_ms.is_none() {
        (
            HandoverRefusalDetail::LendsOnly,
            "the installed agent lends its accounts and does not give them away",
        )
    } else if !with_file_keys {
        (
            HandoverRefusalDetail::PageOutdated,
            "this page is older than the agent and cannot take its copy: reload it",
        )
    } else {
        return None;
    };
    Some(Refused::about(detail, message))
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;
    use HandoverRefusalDetail::{LendsOnly, NotOnThisSystem, PageOutdated};
    use LeaseHolder::{InPageAgent, InstalledAgent};

    fn asked(
        me: LeaseHolder,
        owner_checked: bool,
        renew_lease_for_ms: Option<u64>,
        with_file_keys: bool,
    ) -> Option<HandoverRefusalDetail> {
        let request = InternalServiceRequest::ExportAccountRecords {
            request_id: Uuid::nil(),
            renew_lease_for_ms,
            with_page_values: true,
            with_file_keys,
        };
        refused_export(me, owner_checked, &request).and_then(|refused| refused.detail)
    }

    #[test]
    fn the_installed_agent_only_lends_and_only_to_a_page_that_takes_file_keys() {
        assert_eq!(asked(InstalledAgent, true, Some(1), true), None);
        assert_eq!(
            asked(InstalledAgent, true, Some(1), false),
            Some(PageOutdated)
        );
        assert_eq!(asked(InstalledAgent, true, None, true), Some(LendsOnly));
        assert_eq!(asked(InstalledAgent, true, None, false), Some(LendsOnly));
    }

    #[test]
    fn where_the_user_of_a_connection_is_not_known_nothing_is_sent() {
        for renew in [None, Some(1)] {
            assert_eq!(
                asked(InstalledAgent, false, renew, true),
                Some(NotOnThisSystem)
            );
        }
    }

    #[test]
    fn a_browser_gives_its_own_records_as_before() {
        for renew in [None, Some(1)] {
            assert_eq!(asked(InPageAgent, false, renew, false), None);
        }
    }

    #[test]
    fn a_lease_ends_when_the_agent_says_so() {
        let asked = InternalServiceRequest::ExportAccountRecords {
            request_id: Uuid::nil(),
            renew_lease_for_ms: Some(1),
            with_page_values: false,
            with_file_keys: true,
        };
        let InternalServiceRequest::ExportAccountRecords {
            renew_lease_for_ms: renewed,
            ..
        } = with_a_lasting_lease(asked)
        else {
            unreachable!("the same request")
        };
        assert_eq!(renewed, Some(30_000));
    }

    #[test]
    fn no_other_request_is_refused_here() {
        let request = InternalServiceRequest::GetWriterLease {
            request_id: Uuid::nil(),
        };
        assert!(refused_export(InstalledAgent, false, &request).is_none());
    }
}
