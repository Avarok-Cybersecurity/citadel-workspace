use crate::listener_advert::{
    native_advertised_listeners, refuse_configured_advertise, AdvertiseConfig,
};

fn config(enabled: bool, addresses: Option<&[&str]>) -> AdvertiseConfig {
    AdvertiseConfig {
        enabled,
        addresses: addresses.map(|list| list.iter().map(|a| a.to_string()).collect()),
    }
}

fn refusal(configured: Option<&AdvertiseConfig>) -> String {
    native_advertised_listeners(configured)
        .expect_err("refused")
        .to_string()
}

/// Control: let an absent section mean "disabled" and this fails.
#[test]
fn a_native_server_names_whether_it_advertises() {
    assert!(refusal(None).contains("[advertise] must be set"));
}

#[test]
fn a_disabled_server_advertises_nothing() {
    assert_eq!(
        native_advertised_listeners(Some(&config(false, None))).unwrap(),
        None
    );
}

/// Control: take an enabled section with no addresses as disabled and this fails.
#[test]
fn an_enabled_server_with_no_address_is_refused_at_startup() {
    assert!(refusal(Some(&config(true, None))).contains("names no addresses"));
    assert!(refusal(Some(&config(true, Some(&[])))).contains("names no addresses"));
}

#[test]
fn addresses_on_a_disabled_server_are_refused() {
    let configured = config(false, Some(&["203.0.113.5:12349"]));
    assert!(refusal(Some(&configured)).contains("not enabled"));
}

#[test]
fn an_enabled_server_advertises_what_it_names_in_order() {
    let configured = config(true, Some(&["203.0.113.5:12349", "[2001:db8::5]:12349"]));
    let advert = native_advertised_listeners(Some(&configured))
        .unwrap()
        .expect("advertised");
    let named: Vec<String> = advert.addrs().iter().map(|a| a.to_string()).collect();
    assert_eq!(named, ["203.0.113.5:12349", "[2001:db8::5]:12349"]);
}

#[test]
fn an_address_that_does_not_parse_or_cannot_be_dialled_is_refused_by_name() {
    let unparsed = config(true, Some(&["example.com:12349"]));
    assert!(refusal(Some(&unparsed)).contains("\"example.com:12349\" is not ip:port"));
    let wildcard = config(true, Some(&["[::]:12349"]));
    assert!(refusal(Some(&wildcard)).contains("not an address a client could dial"));
}

#[test]
fn a_hosted_server_refuses_the_section() {
    assert!(refuse_configured_advertise(None).is_ok());
    let err = refuse_configured_advertise(Some(&config(false, None))).unwrap_err();
    assert!(err.to_string().contains("hosted server"));
}

#[test]
fn the_section_reads_from_toml_and_refuses_unknown_keys() {
    let read: AdvertiseConfig =
        toml::from_str("enabled = true\naddresses = [\"203.0.113.5:12349\"]").unwrap();
    assert_eq!(read, config(true, Some(&["203.0.113.5:12349"])));
    assert!(toml::from_str::<AdvertiseConfig>("enabled = false\nport = 1").is_err());
    assert!(toml::from_str::<AdvertiseConfig>("addresses = []").is_err());
}
