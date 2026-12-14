use super::*;

const HOSTED: &str = "https://work.avarok.net";
const PORT: u16 = 22345;

fn policy() -> OriginPolicy {
    OriginPolicy::parse(&format!("{HOSTED},https://acme.work.avarok.net")).unwrap()
}

fn request<'a>(authority: &'a str, path: &'a str, origin: Option<&'a str>) -> ConnectRequest<'a> {
    ConnectRequest {
        authority,
        path,
        origin,
    }
}

#[test]
fn the_hosted_page_is_admitted_with_its_origin() {
    let got = admit(
        request("127.0.0.1:22345", SESSION_PATH, Some(HOSTED)),
        PORT,
        &policy(),
    );
    assert_eq!(got.as_deref(), Ok(HOSTED));
    let tenant = admit(
        request(
            "127.0.0.1:22345",
            SESSION_PATH,
            Some("https://acme.work.avarok.net"),
        ),
        PORT,
        &policy(),
    );
    assert_eq!(tenant.as_deref(), Ok("https://acme.work.avarok.net"));
}

#[test]
fn another_path_is_refused() {
    for path in [
        "/",
        "/citadel-agent",
        "/citadel-agent/v2",
        "/citadel-agent/v1/",
        "/CITADEL-AGENT/V1",
    ] {
        let got = admit(
            request("127.0.0.1:22345", path, Some(HOSTED)),
            PORT,
            &policy(),
        );
        assert_eq!(got, Err(Refusal::WrongPath), "{path}");
    }
}

#[test]
fn another_authority_is_refused() {
    for authority in [
        "127.0.0.1:22346",
        "localhost:22345",
        "[::1]:22345",
        "127.0.0.2:22345",
        "evil.example:22345",
        "127.0.0.1",
        "",
    ] {
        let got = admit(
            request(authority, SESSION_PATH, Some(HOSTED)),
            PORT,
            &policy(),
        );
        assert_eq!(got, Err(Refusal::AuthorityNotThisListener), "{authority:?}");
    }
}

#[test]
fn a_missing_origin_is_refused_even_under_any() {
    let req = request("127.0.0.1:22345", SESSION_PATH, None);
    assert_eq!(admit(req, PORT, &policy()), Err(Refusal::MissingOrigin));
    assert_eq!(
        admit(req, PORT, &OriginPolicy::Any),
        Err(Refusal::MissingOrigin)
    );
}

#[test]
fn a_null_origin_is_refused_even_under_any() {
    for null in ["null", "NULL"] {
        let req = request("127.0.0.1:22345", SESSION_PATH, Some(null));
        assert_eq!(admit(req, PORT, &policy()), Err(Refusal::NullOrigin));
        assert_eq!(
            admit(req, PORT, &OriginPolicy::Any),
            Err(Refusal::NullOrigin)
        );
    }
}

#[test]
fn an_unlisted_origin_is_refused_exactly() {
    for origin in [
        "https://evil.example",
        "http://work.avarok.net",
        "https://work.avarok.net:443",
        "https://work.avarok.net.evil.example",
        "https://other.work.avarok.net",
    ] {
        let got = admit(
            request("127.0.0.1:22345", SESSION_PATH, Some(origin)),
            PORT,
            &policy(),
        );
        assert_eq!(got, Err(Refusal::OriginNotListed), "{origin}");
    }
}

#[test]
fn only_a_wrong_path_is_answered_not_found() {
    assert!(Refusal::WrongPath.is_not_found());
    for r in [
        Refusal::AuthorityNotThisListener,
        Refusal::MissingOrigin,
        Refusal::NullOrigin,
        Refusal::OriginNotListed,
    ] {
        assert!(!r.is_not_found());
    }
}
