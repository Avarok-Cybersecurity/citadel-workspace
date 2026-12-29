use super::*;
use citadel_wire::udp_traversal::turn_relay::{TurnRelayIdentity, TurnTransport};

fn server(url: &str, label: Option<&str>) -> TurnServerCredential {
    let server = TurnServerCredential::new(url, "user", "secret", None).unwrap();
    match label {
        Some(label) => server.with_relay(TurnRelayIdentity::new(label, None).unwrap()),
        None => server,
    }
}

fn reported(url: Option<&str>, transport: Option<TurnTransport>) -> ReportedRelay {
    ReportedRelay {
        url: url.map(String::from),
        transport,
    }
}

fn named(choice: &RelayChoice) -> Option<&str> {
    choice.relay.as_ref().map(|r| r.label.as_str())
}

#[test]
fn the_relay_is_the_one_configured_with_the_reported_url() {
    let given = [
        server("turn:one.example:3478?transport=udp", Some("Relay 1")),
        server("turns:two.example:443?transport=tcp", Some("Relay 2")),
    ];
    let tls = Some(TurnTransport::Tls);
    let two = choice_of(
        &reported(Some("turns:two.example:443?transport=tcp"), tls),
        &given,
    );
    assert_eq!((named(&two), two.transport), (Some("Relay 2"), tls));
    // Written without the parts the scheme implies, it is the same URL.
    let one = choice_of(&reported(Some("turn:one.example"), None), &given);
    let udp = Some(TurnTransport::Udp);
    assert_eq!((named(&one), one.transport), (Some("Relay 1"), udp));
}

#[test]
fn a_relay_that_cannot_be_told_is_not_named() {
    let given = [
        server("turn:one.example:3478", Some("Relay 1")),
        server("turn:one.example:3478", Some("Another name")),
        server("turn:two.example:3478", None),
    ];
    for url in [
        None,
        Some("turn:one.example:3478"),
        Some("turn:two.example:3478"),
        Some("turn:elsewhere.example:3478"),
        Some("not a url"),
    ] {
        assert_eq!(
            named(&choice_of(&reported(url, None), &given)),
            None,
            "{url:?}"
        );
    }
    // Firefox reports how it reaches its relay without saying which: that part is known.
    let tcp = Some(TurnTransport::Tcp);
    assert_eq!(choice_of(&reported(None, tcp), &given).transport, tcp);
    assert_eq!(
        choice_of(&reported(None, None), &given),
        RelayChoice::default()
    );
}
