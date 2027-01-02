use uuid::Uuid;

use super::*;

fn act(action: VpnAction) -> InternalServiceRequest {
    InternalServiceRequest::VpnAct {
        request_id: Uuid::nil(),
        cid: 1,
        action,
    }
}

fn reading(approval_helps: bool) -> Reading {
    Reading {
        support: VpnSupport::NeedsHelper,
        held: false,
        ended: None,
        approval_helps,
        unfit: None,
    }
}

#[test]
fn an_administrator_is_asked_only_when_the_person_clicks_and_only_when_it_would_help() {
    let click = act(VpnAction::PrepareHelper);
    assert!(is_for(&click, reading(true)));
    assert!(!is_for(&click, reading(false)));
    assert!(!is_for(&act(VpnAction::Resume), reading(true)));
    let read = InternalServiceRequest::GetVpnSettings {
        request_id: Uuid::nil(),
        cid: 1,
    };
    assert!(!is_for(&read, reading(true)));
}

#[test]
fn whatever_did_not_make_the_helper_answer_is_said() {
    let after = |asked| outcome(asked, VpnSupport::NeedsHelper);
    assert_eq!(outcome(Approval::Given, VpnSupport::Ready), Ok(()));
    assert_eq!(after(Approval::Given), Err(VpnFailureReason::Unavailable));
    for (asked, reason) in [
        (Approval::Closed, VpnFailureReason::HelperPromptClosed),
        (Approval::Refused, VpnFailureReason::HelperNotAllowed),
        (Approval::CannotAsk, VpnFailureReason::HelperCannotAsk),
    ] {
        assert_eq!(after(asked), Err(reason));
    }
    assert_eq!(after(Approval::Failed), Err(VpnFailureReason::Unavailable));
    assert_eq!(after(Approval::AlreadyAsking), Ok(()));
}
