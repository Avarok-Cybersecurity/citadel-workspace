use super::super::wire_resource::*;
use super::*;

#[test]
fn every_reason_code_is_its_wire_text_and_back() {
    for code in ReasonCode::ALL {
        let text = serde_json::to_string(&code).unwrap();
        assert_eq!(text, format!("\"{}\"", code.as_str()));
        assert_eq!(serde_json::from_str::<ReasonCode>(&text).unwrap(), code);
    }
    assert!(
        serde_json::from_str::<ReasonCode>("\"server_error\"").is_err(),
        "closed"
    );
}

#[test]
fn a_token_answer_carries_refresh_only_when_given() {
    let answer = TokenResponse {
        token_type: TOKEN_TYPE.into(),
        access_token: "cwt_x".into(),
        expires_in: 600,
        refresh_token: None,
        id_token: "a.b.c".into(),
        grants: [Grant::Profile].into_iter().collect(),
        iss: "acme.example".into(),
    };
    let text = serde_json::to_string(&answer).unwrap();
    assert!(!text.contains("refresh_token"));
    assert!(text.contains(r#""grants":["profile"]"#));
    assert!(serde_json::from_str::<TokenResponse>(&text.replace("}", r#","scope":"x"}"#)).is_err());
}

#[test]
fn introspection_is_active_true_with_claims_or_active_false_alone() {
    let inactive: IntrospectResponse = serde_json::from_str(r#"{"active":false}"#).unwrap();
    assert_eq!(inactive, IntrospectResponse::Inactive { active: False });
    assert!(serde_json::from_str::<IntrospectResponse>(r#"{"active":true}"#).is_err());
    let active = r#"{"active":true,"sub":"s","aud":"a","grants":["profile"],"exp":1,"iss":"i"}"#;
    assert!(matches!(
        serde_json::from_str(active).unwrap(),
        IntrospectResponse::Active { .. }
    ));
}

#[test]
fn popup_messages_are_tagged_by_type() {
    let hello: PopupMessage =
        serde_json::from_str(r#"{"type":"citadel-oauth-hello","state":"s"}"#).unwrap();
    assert_eq!(hello, PopupMessage::Hello { state: "s".into() });
    let denied = r#"{"type":"citadel-oauth-result","state":"s","iss":"i","error":"access_denied"}"#;
    assert!(matches!(
        serde_json::from_str(denied).unwrap(),
        PopupMessage::Result {
            error: Some(ReasonCode::AccessDenied),
            code: None,
            ..
        }
    ));
    assert!(serde_json::from_str::<PopupMessage>(
        r#"{"type":"citadel-oauth-hello","state":"s","x":1}"#
    )
    .is_err());
    assert_eq!(
        serde_json::to_value(PopupMessage::Ack { state: "s".into() }).unwrap()["type"],
        POPUP_ACK
    );
}
