use crate::web_listener::*;

fn web(bind: &str, endpoint: &str) -> WebConfig {
    WebConfig {
        bind: bind.into(),
        web_endpoint: endpoint.into(),
    }
}
fn err(result: Result<Option<WebListener>, citadel_sdk::prelude::NetworkError>) -> String {
    format!("{:?}", result.unwrap_err())
}

#[test]
fn no_section_and_no_environment_open_nothing() {
    assert_eq!(native_web_listener(None, None, None).unwrap(), None);
}

#[test]
fn the_section_names_the_listener_and_the_url_it_advertises() {
    let listener = native_web_listener(
        None,
        None,
        Some(&web("0.0.0.0:12350", "wss://work.example.com/citadel")),
    )
    .unwrap()
    .unwrap();
    assert_eq!(listener.bind, "0.0.0.0:12350".parse().unwrap());
    assert_eq!(listener.endpoint.as_str(), "wss://work.example.com/citadel");
}

#[test]
fn the_environment_wins_over_the_section_and_must_name_both() {
    let section = web("0.0.0.0:12350", "wss://work.example.com/");
    let listener = native_web_listener(
        Some("127.0.0.1:12351"),
        Some("ws://127.0.0.1:12351/"),
        Some(&section),
    )
    .unwrap()
    .unwrap();
    assert_eq!(listener.bind, "127.0.0.1:12351".parse().unwrap());
    for (bind, endpoint) in [
        (Some("127.0.0.1:12351"), None),
        (None, Some("ws://127.0.0.1:12351/")),
    ] {
        let error = err(native_web_listener(bind, endpoint, Some(&section)));
        assert!(
            error.contains(WEB_BIND_ENV) && error.contains(WEB_ENDPOINT_ENV),
            "{error}"
        );
    }
}

#[test]
fn a_bad_bind_or_url_is_refused_by_name() {
    let error = err(native_web_listener(
        None,
        None,
        Some(&web("localhost", "ws://127.0.0.1:1/")),
    ));
    assert!(error.contains("bind"), "{error}");
    for bad in [
        "https://work.example.com/",
        "work.example.com",
        "tcp://1.2.3.4:5",
    ] {
        let error = err(native_web_listener(
            None,
            None,
            Some(&web("0.0.0.0:12350", bad)),
        ));
        assert!(error.contains("web_endpoint"), "{bad}: {error}");
    }
}

#[test]
fn the_agents_port_is_never_the_listeners() {
    let error = err(native_web_listener(
        None,
        None,
        Some(&web(&format!("0.0.0.0:{AGENT_PORT}"), "ws://127.0.0.1:1/")),
    ));
    assert!(error.contains("agent"), "{error}");
}

#[test]
fn a_hosted_server_refuses_the_section() {
    assert!(refuse_configured_web(None).is_ok());
    let error = format!(
        "{:?}",
        refuse_configured_web(Some(&web("0.0.0.0:12350", "ws://x:1/"))).unwrap_err()
    );
    assert!(error.contains("[web]"), "{error}");
}

#[test]
fn a_section_missing_a_key_or_naming_another_does_not_parse() {
    #[derive(serde::Deserialize)]
    #[allow(dead_code)]
    struct Kernel {
        web: WebConfig,
    }
    assert!(toml::from_str::<Kernel>("[web]\nbind = \"0.0.0.0:12350\"\n").is_err());
    assert!(toml::from_str::<Kernel>("[web]\nweb_endpoint = \"ws://x:1/\"\n").is_err());
    assert!(toml::from_str::<Kernel>(
        "[web]\nbind = \"0.0.0.0:1\"\nweb_endpoint = \"ws://x:1/\"\nport = 1\n"
    )
    .is_err());
}

#[test]
fn the_shipped_kernel_toml_names_no_listener_and_a_section_appended_to_it_is_read() {
    let shipped = include_str!("../../docker/workspace-server/kernel.toml");
    let parsed: crate::config::ServerConfig =
        toml::from_str(shipped).expect("the shipped kernel.toml parses");
    assert_eq!(parsed.web, None);
    let with_web = format!(
        "{shipped}\n[web]\nbind = \"127.0.0.1:12350\"\nweb_endpoint = \"wss://a.example/ws\"\n"
    );
    let parsed: crate::config::ServerConfig = toml::from_str(&with_web).expect("parses with [web]");
    assert_eq!(
        parsed.web,
        Some(web("127.0.0.1:12350", "wss://a.example/ws"))
    );
}
