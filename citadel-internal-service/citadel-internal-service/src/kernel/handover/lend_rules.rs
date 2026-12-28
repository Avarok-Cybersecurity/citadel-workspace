//! What the installed agent refuses to send, decided from the request alone, before anything is
//! read or stopped for it. Pure.

use super::lease::lasting;
use super::take_rules::Refused;
use citadel_internal_service_types::{
    HandoverRefusalDetail, InternalServiceRequest, LeaseHolder, LeaseIntent,
};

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
/// Which accounts an answer carries is reach.rs.
pub(crate) fn refused_export(me: LeaseHolder, request: &InternalServiceRequest) -> Option<Refused> {
    let InternalServiceRequest::ExportAccountRecords {
        renew_lease_for_ms,
        with_file_keys,
        only_kept_sessions,
        ..
    } = request
    else {
        return None;
    };
    // The sessions stay here: the page keeps them for a restart (side_sessions.rs).
    if me != LeaseHolder::InstalledAgent || *only_kept_sessions {
        return None;
    }
    let (detail, message) = if renew_lease_for_ms.is_none() {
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
    use HandoverRefusalDetail::{LendsOnly, PageOutdated};
    use LeaseHolder::{InPageAgent, InstalledAgent};

    fn asked(
        me: LeaseHolder,
        renew_lease_for_ms: Option<u64>,
        with_file_keys: bool,
    ) -> Option<HandoverRefusalDetail> {
        let request = InternalServiceRequest::ExportAccountRecords {
            request_id: Uuid::nil(),
            renew_lease_for_ms,
            with_page_values: true,
            with_file_keys,
            only_kept_sessions: false,
        };
        refused_export(me, &request).and_then(|refused| refused.detail)
    }

    #[test]
    fn the_installed_agent_only_lends_and_only_to_a_page_that_takes_file_keys() {
        assert_eq!(asked(InstalledAgent, Some(1), true), None);
        assert_eq!(asked(InstalledAgent, Some(1), false), Some(PageOutdated));
        assert_eq!(asked(InstalledAgent, None, true), Some(LendsOnly));
        assert_eq!(asked(InstalledAgent, None, false), Some(LendsOnly));
    }

    #[test]
    fn a_page_is_lent_the_sessions_it_signed_in_however_it_asks() {
        for (renew_lease_for_ms, with_file_keys) in [(None, false), (Some(1), true)] {
            let request = InternalServiceRequest::ExportAccountRecords {
                request_id: Uuid::nil(),
                renew_lease_for_ms,
                with_page_values: false,
                with_file_keys,
                only_kept_sessions: true,
            };
            assert!(refused_export(InstalledAgent, &request).is_none());
        }
    }

    #[test]
    fn a_browser_gives_its_own_records_as_before() {
        for renew in [None, Some(1)] {
            assert_eq!(asked(InPageAgent, renew, false), None);
        }
    }

    #[test]
    fn a_lease_ends_when_the_agent_says_so() {
        let asked = InternalServiceRequest::ExportAccountRecords {
            request_id: Uuid::nil(),
            renew_lease_for_ms: Some(1),
            with_page_values: false,
            with_file_keys: true,
            only_kept_sessions: false,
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
        assert!(refused_export(InstalledAgent, &request).is_none());
    }
}
