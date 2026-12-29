use super::*;
use std::cell::RefCell;
use std::future::ready;

fn stands(connecting: bool, line: &str) -> TrayVpn {
    TrayVpn {
        cid: 0,
        request_id: None,
        available: true,
        on: true,
        can_switch: true,
        connecting,
        line: line.to_owned(),
        account: None,
        refused: None,
        action: None,
    }
}

/// What is told where the agent answers `answers` in turn, and what it was asked.
fn told(answers: Vec<TrayVpn>) -> (Result<String, String>, Vec<Option<bool>>) {
    let (answers, asked) = (RefCell::new(answers.into_iter()), RefCell::new(vec![]));
    let ask = |set| {
        asked.borrow_mut().push(set);
        ready(Ok(answers.borrow_mut().next().expect("asked too often")))
    };
    let told = futures::executor::block_on(connected(ask, || ready(())));
    (told, asked.into_inner())
}

#[test]
fn it_is_turned_on_once_and_said_when_it_is_on() {
    let through = TrayVpn {
        account: Some("anna".into()),
        ..stands(false, "On, through Frankfurt")
    };
    let (told, asked) = told(vec![stands(true, "Connecting"), through]);
    assert_eq!(told, Ok("On, through Frankfurt (anna)".into()));
    assert_eq!(asked, [Some(true), None]);
}

#[test]
fn a_click_that_did_nothing_fails_with_the_reason() {
    let refused = TrayVpn {
        refused: Some("Sign in to use the VPN".into()),
        ..stands(false, "Off")
    };
    assert_eq!(told(vec![refused]).0, Err("Sign in to use the VPN".into()));
    let without = TrayVpn {
        available: false,
        ..stands(false, "")
    };
    assert_eq!(told(vec![without]).0, Err(NO_VPN.into()));
}

#[test]
fn one_that_goes_on_connecting_is_not_waited_for_without_end() {
    let (told, asked) = told(vec![stands(true, "Connecting"); LOOKS + 1]);
    assert_eq!(told, Ok("Connecting".into()));
    assert_eq!(asked.len(), LOOKS + 1);
}

#[test]
fn only_an_agent_on_this_computer_is_told_the_token() {
    let file = tempfile::NamedTempFile::new().unwrap();
    let read = |text: &str| {
        std::fs::write(file.path(), text).unwrap();
        agent(file.path())
    };
    let here: SocketAddr = "127.0.0.1:4000".parse().unwrap();
    assert_eq!(
        read("127.0.0.1:4000\nsecret\n"),
        Some((here, "secret".into()))
    );
    for wrong in [
        "",
        "127.0.0.1:4000",
        "127.0.0.1:4000\n",
        "192.0.2.1:4000\nsecret\n",
    ] {
        assert_eq!(read(wrong), None, "{wrong:?}");
    }
    assert_eq!(agent(Path::new("/nonexistent/notices")), None);
}
