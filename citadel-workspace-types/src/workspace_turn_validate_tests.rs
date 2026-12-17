use crate::workspace_turn::*;
use crate::workspace_turn_validate::*;

fn draft(
    credentials: Option<WorkspaceTurnCredentials>,
    lifetime: Option<u32>,
) -> WorkspaceTurnServerDraft {
    WorkspaceTurnServerDraft {
        label: "Office TURN".into(),
        urls: vec![
            "turns:turn.example.org:5349?transport=tcp".into(),
            "turn:turn.example.org:3478?transport=udp".into(),
        ],
        region: Some("Frankfurt".into()),
        country: Some("DE".into()),
        priority: WorkspaceTurnPriority::BeforeCitadel,
        enabled: true,
        credential_lifetime_secs: lifetime,
        credentials,
    }
}

fn secret() -> Option<WorkspaceTurnCredentials> {
    Some(WorkspaceTurnCredentials::SharedSecret {
        secret: "0123456789abcdef".into(),
    })
}

fn static_pair() -> Option<WorkspaceTurnCredentials> {
    Some(WorkspaceTurnCredentials::Static {
        username: "office".into(),
        password: "hunter2hunter2".into(),
    })
}

#[test]
fn every_accepted_url_shape_is_accepted() {
    for url in [
        "turn:turn.example.org",
        "turn:turn.example.org:3478",
        "turn:turn.example.org:3478?transport=udp",
        "turn:turn.example.org:3478?transport=tcp",
        "turns:turn.example.org:5349?transport=tcp",
        "turns:turn.example.org",
        "turn:192.0.2.10:3478",
        "turn:[2001:db8::1]:3478?transport=udp",
        "turn:[2001:db8::1]",
        "turn:localhost",
        "turn:Turn-1.Example.ORG.:3478",
    ] {
        assert_eq!(validate_turn_url(url), Ok(()), "{url}");
    }
}

#[test]
fn anything_else_is_refused() {
    for url in [
        "",
        "turn.example.org:5349",
        "stun:turn.example.org:3478",
        "TURN:turn.example.org",
        "turns:turn.example.org:5349?transport=udp",
        "turn:turn.example.org:3478?transport=sctp",
        "turn:turn.example.org:3478?transport=udp&x=1",
        "turn:turn.example.org:0",
        "turn:turn.example.org:65536",
        "turn:turn.example.org:34a8",
        "turn:turn.example.org:",
        "turn:",
        "turn:user@turn.example.org",
        "turn:turn.example.org/path",
        "turn:turn example.org",
        "turn:-bad.example.org",
        "turn:bad-.example.org",
        "turn:1.2.3.999",
        "turn:[2001:db8::zz]:3478",
        "turn:[2001:db8::1",
        "turn:[2001:db8::1]x",
        "turn:turn.example.org:3478\n",
        "turn://turn.example.org",
    ] {
        assert!(validate_turn_url(url).is_err(), "{url:?} was accepted");
    }
}

#[test]
fn a_refusal_names_the_position_never_the_host() {
    let mut bad = draft(secret(), Some(600));
    bad.urls.push("stun:secret-host.internal:3478".into());
    let err = validate_turn_draft(&bad, None).unwrap_err();
    assert!(err.starts_with("URL 3 "), "{err}");
    assert!(!err.contains("secret-host"), "{err}");
}

#[test]
fn a_complete_draft_of_each_kind_is_accepted() {
    assert_eq!(
        validate_turn_draft(&draft(secret(), Some(600)), None),
        Ok(())
    );
    assert_eq!(
        validate_turn_draft(&draft(static_pair(), None), None),
        Ok(())
    );
    // Editing without new credentials is checked against the stored kind.
    let kind = Some(WorkspaceTurnCredentialKind::SharedSecret);
    assert_eq!(validate_turn_draft(&draft(None, Some(60)), kind), Ok(()));
}

#[test]
fn the_lifetime_belongs_to_a_shared_secret_and_is_bounded() {
    for lifetime in [None, Some(59), Some(86_401), Some(0)] {
        assert!(
            validate_turn_draft(&draft(secret(), lifetime), None).is_err(),
            "{lifetime:?}"
        );
    }
    for lifetime in [Some(60), Some(86_400)] {
        assert!(
            validate_turn_draft(&draft(secret(), lifetime), None).is_ok(),
            "{lifetime:?}"
        );
    }
    assert!(validate_turn_draft(&draft(static_pair(), Some(600)), None).is_err());
    let stored_static = Some(WorkspaceTurnCredentialKind::Static);
    assert!(validate_turn_draft(&draft(None, Some(600)), stored_static).is_err());
}

#[test]
fn a_new_server_needs_credentials() {
    assert!(validate_turn_draft(&draft(None, Some(600)), None).is_err());
}

#[test]
fn fields_are_bounded() {
    let mut d = draft(secret(), Some(600));
    d.label = "x".repeat(MAX_TURN_LABEL_CHARS);
    assert!(validate_turn_draft(&d, None).is_ok());
    d.label = "x".repeat(MAX_TURN_LABEL_CHARS + 1);
    assert!(validate_turn_draft(&d, None).is_err());
    for label in ["", " lead", "trail ", "a\u{7}b"] {
        d.label = label.into();
        assert!(validate_turn_draft(&d, None).is_err(), "{label:?}");
    }
    let mut d = draft(secret(), Some(600));
    d.urls = Vec::new();
    assert!(validate_turn_draft(&d, None).is_err());
    d.urls = vec!["turn:t.example:3478".into(); MAX_TURN_URLS + 1];
    assert!(validate_turn_draft(&d, None).is_err());
}

#[test]
fn credentials_are_bounded() {
    let short = Some(WorkspaceTurnCredentials::SharedSecret {
        secret: "x".repeat(MIN_TURN_SHARED_SECRET_CHARS - 1),
    });
    assert!(validate_turn_draft(&draft(short, Some(600)), None).is_err());
    let weak = Some(WorkspaceTurnCredentials::Static {
        username: "office".into(),
        password: "1234567".into(),
    });
    assert!(validate_turn_draft(&draft(weak, None), None).is_err());
    let nameless = Some(WorkspaceTurnCredentials::Static {
        username: String::new(),
        password: "hunter2hunter2".into(),
    });
    assert!(validate_turn_draft(&draft(nameless, None), None).is_err());
}

/// The region is the admin's to give or leave out: unset is valid and is shown as nothing, but a
/// region that is given is held to a label's rules, so a blank one is never stored or granted.
#[test]
fn a_region_is_optional_but_never_blank() {
    let mut d = draft(secret(), Some(600));
    d.region = None;
    assert!(validate_turn_draft(&d, None).is_ok());
    d.region = Some("x".repeat(MAX_TURN_REGION_CHARS));
    assert!(validate_turn_draft(&d, None).is_ok());
    for region in [
        String::new(),
        " lead".into(),
        "trail ".into(),
        "a\u{7}b".into(),
        "x".repeat(MAX_TURN_REGION_CHARS + 1),
    ] {
        d.region = Some(region.clone());
        assert!(validate_turn_draft(&d, None).is_err(), "{region:?}");
    }
}

/// The country is the admin's to give or leave out, and a given one is an ISO 3166-1 alpha-2
/// code's shape: a flag is drawn from exactly those two letters, so nothing else is stored.
#[test]
fn a_country_is_optional_but_only_ever_two_capital_letters() {
    let mut d = draft(secret(), Some(600));
    for country in [None, Some("DE"), Some("US")] {
        d.country = country.map(Into::into);
        assert!(validate_turn_draft(&d, None).is_ok(), "{country:?}");
    }
    for country in ["", "de", "D", "DEU", "D1", " DE", "🇩🇪", "ÄB"] {
        d.country = Some(country.into());
        let refused = validate_turn_draft(&d, None).expect_err(country);
        assert!(refused.starts_with("country:"), "{country:?}: {refused}");
    }
}
