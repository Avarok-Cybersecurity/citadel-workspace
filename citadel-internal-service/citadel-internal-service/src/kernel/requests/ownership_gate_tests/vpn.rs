//! An account's VPN choices, the prompt for the helper and the line it lends are for its own windows
//! only: one agent serves every account on the computer, and programs beside the page reach it too.
use super::{gate_decision, refusal_response, requires_owned_session, GateDecision, REFUSED};
use citadel_internal_service_types::vpn::{VpnAction, VpnFailureReason, VpnSettings};
use citadel_internal_service_types::vpn_offer::{VpnOffer, VpnOfferRefusal};
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use uuid::Uuid;

fn all(request_id: Uuid) -> [InternalServiceRequest; 6] {
    [
        InternalServiceRequest::GetVpnSettings { request_id, cid: 7 },
        InternalServiceRequest::SetVpnSettings {
            request_id,
            cid: 7,
            settings: VpnSettings::unchosen(),
        },
        InternalServiceRequest::VpnAct {
            request_id,
            cid: 7,
            action: VpnAction::Resume,
        },
        InternalServiceRequest::VpnAct {
            request_id,
            cid: 7,
            action: VpnAction::PrepareHelper,
        },
        InternalServiceRequest::GetVpnOffer { request_id, cid: 7 },
        InternalServiceRequest::SetVpnOffer {
            request_id,
            cid: 7,
            offer: VpnOffer::unchosen(),
        },
    ]
}

#[test]
fn vpn_settings_need_a_session_the_caller_owns() {
    for request in all(Uuid::new_v4()) {
        assert_eq!(request.session_cid(), Some(7));
        assert!(requires_owned_session(&request), "{request:?}");
        assert!(matches!(
            gate_decision(&request, None),
            GateDecision::Refuse { .. }
        ));
        assert!(matches!(
            gate_decision(&request, Some(false)),
            GateDecision::Refuse { .. }
        ));
        assert_eq!(gate_decision(&request, Some(true)), GateDecision::Proceed);
    }
}

#[test]
fn a_refused_vpn_request_is_answered_with_its_own_request_id() {
    let request_id = Uuid::new_v4();
    for request in all(request_id) {
        let answer = refusal_response(&request, Uuid::new_v4(), REFUSED).expect("answer");
        match answer.response {
            InternalServiceResponse::VpnSettingsFailure(f) => assert_eq!(
                (f.request_id, f.cid, f.reason),
                (Some(request_id), 7, VpnFailureReason::NotYourSession)
            ),
            InternalServiceResponse::VpnOfferFailure(f) => assert_eq!(
                (f.request_id, f.cid, f.reason),
                (Some(request_id), 7, VpnOfferRefusal::NotYourSession)
            ),
            other => panic!("wrong response shape: {other:?}"),
        }
    }
}
