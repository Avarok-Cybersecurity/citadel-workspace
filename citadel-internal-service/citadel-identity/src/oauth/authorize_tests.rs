use super::*;

fn sample() -> AuthorizeRequest {
    AuthorizeRequest {
        client_id: "cwa_pq-oauth_default_app00".into(),
        grants: [Grant::Profile, Grant::Renew].into_iter().collect(),
        code_challenge: crate::oauth::code_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
            .unwrap(),
        state: "c3RhdGUtc3RhdGUtc3RhdGU".into(),
        nonce: "bm9uY2Utbm9uY2Utbm9uY2U".into(),
        target: ReturnTarget::WebMessage {
            origin: "https://app.example".into(),
        },
    }
}

#[test]
fn a_built_link_parses_back_to_itself() {
    let request = sample();
    assert_eq!(AuthorizeRequest::parse(&request.to_query()), Ok(request));
}

#[test]
fn scope_is_an_alias_but_not_beside_grants() {
    let query = sample().to_query().replace("grants=", "scope=");
    assert!(AuthorizeRequest::parse(&query).is_ok());
    let both = format!("{}&scope=profile", sample().to_query());
    assert_eq!(
        AuthorizeRequest::parse(&both).unwrap_err().code(),
        crate::oauth::ReasonCode::InvalidRequest
    );
}

#[test]
fn an_extra_or_repeated_parameter_is_refused() {
    let extra = format!("{}&prompt=none", sample().to_query());
    assert!(AuthorizeRequest::parse(&extra).is_err());
    let repeated = format!("{}&state=c3RhdGUtc3RhdGUtc3RhdGU", sample().to_query());
    assert!(AuthorizeRequest::parse(&repeated).is_err());
}

#[test]
fn an_unknown_grant_has_its_own_reason() {
    let query = sample()
        .to_query()
        .replace("profile%20renew", "profile%20email");
    assert_eq!(
        AuthorizeRequest::parse(&query).unwrap_err().code(),
        crate::oauth::ReasonCode::InvalidGrantId
    );
}

#[test]
fn only_sha3_256_is_a_method() {
    let query = sample().to_query().replace("SHA3-256", "S256");
    assert_eq!(
        AuthorizeRequest::parse(&query).unwrap_err(),
        AuthorizeError::UnsupportedChallengeMethod
    );
}

#[test]
fn origins_are_exact_https() {
    for good in ["https://app.example", "https://a.b.example:8443"] {
        assert!(is_exact_origin(good), "{good}");
    }
    for bad in [
        "http://app.example",
        "https://app.example/",
        "https://App.example",
        "https://app.example:443",
        "https://user@app.example",
        "https://*.example",
        "https://app.example:0",
        "https://app.example:99999",
        "https://",
    ] {
        assert!(!is_exact_origin(bad), "{bad}");
    }
}

#[test]
fn the_mode_and_its_target_must_agree() {
    let mismatched = sample().to_query().replace("web_message", "query");
    assert!(AuthorizeRequest::parse(&mismatched).is_err());
    let mut query = sample();
    query.target = ReturnTarget::Query {
        redirect_uri: "https://app.example/cb".into(),
    };
    assert_eq!(
        AuthorizeRequest::parse(&query.to_query()),
        Ok(query.clone())
    );
    assert_eq!(
        query.target.origin().as_deref(),
        Some("https://app.example")
    );
    assert_eq!(origin_of_redirect("https://app.example/cb#frag"), None);
    assert_eq!(origin_of_redirect("https://app.example"), None);
}
