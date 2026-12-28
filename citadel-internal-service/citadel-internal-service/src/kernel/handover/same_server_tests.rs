use super::*;
use std::collections::HashMap;

const HOST: (&str, &str) = ("_AGENT_SERVER_HOST", "host");
const URL: (&str, &str) = ("_INTERNAL_SERVER_ENDPOINT", "url");
const NAME: (&str, &str) = ("_INTERNAL_SERVER_ENDPOINT", "name");
const WEB: (&str, &str) = ("_INTERNAL_SERVER_ENDPOINT", "web");
const PIN: (&str, &str) = ("_AGENT_IDENTITY_PIN", "pin");

fn record(entries: &[((&str, &str), &str)]) -> ByteMap {
    let mut own: HashMap<String, HashMap<String, Vec<u8>>> = HashMap::new();
    for ((key, sub_key), value) in entries {
        let _none = own
            .entry((*key).into())
            .or_default()
            .insert((*sub_key).into(), value.as_bytes().to_vec());
    }
    HashMap::from([(0, own)])
}

fn at(addr: &str) -> SocketAddr {
    addr.parse().unwrap()
}

fn same(own: &[((&str, &str), &str)], theirs: &[((&str, &str), &str)]) -> bool {
    let here = at("192.0.2.1:443");
    same_server((here, &record(own)), (here, &record(theirs)))
}

const ACME: ((&str, &str), &str) = (HOST, "acme.example");
const OTHER: ((&str, &str), &str) = (HOST, "other.example");
const ACME_URL: ((&str, &str), &str) = (URL, "wss://acme.example/");
const OTHER_URL: ((&str, &str), &str) = (URL, "wss://other.example/");

#[test]
fn another_host_or_address_is_another_server() {
    assert!(same(&[ACME], &[ACME]));
    assert!(!same(&[ACME], &[OTHER]));
    assert!(!same(&[ACME], &[]));
    assert!(!same(&[], &[ACME]), "a host of the sender's choosing");
    let own = record(&[ACME]);
    assert!(!same_server(
        (at("192.0.2.1:443"), &own),
        (at("192.0.2.2:443"), &own)
    ));
}

#[test]
fn the_saved_host_does_not_answer_for_another_url() {
    assert!(same(&[ACME, ACME_URL], &[ACME, ACME_URL]));
    assert!(!same(&[ACME, ACME_URL], &[ACME, OTHER_URL]));
    assert!(!same(&[ACME], &[ACME, OTHER_URL]));
    assert!(!same(&[ACME, ACME_URL], &[ACME]));
}

#[test]
fn without_a_saved_host_the_url_still_decides() {
    assert!(same(&[ACME_URL], &[ACME_URL]));
    assert!(!same(&[ACME_URL], &[OTHER_URL]));
}

#[test]
fn a_name_added_on_the_other_agent_is_the_hosts() {
    let named = |name| [(HOST, "acme.example:12349"), (NAME, name)];
    let unnamed = [(HOST, "acme.example:12349")];
    assert!(same(&unnamed, &named("acme.example")));
    assert!(same(&named("acme.example"), &unnamed));
    assert!(!same(&unnamed, &named("other.example")));
    assert!(!same(&named("acme.example"), &named("other.example")));
    assert!(!same(&[], &[(NAME, "acme.example")]));
    let six = [(HOST, "[2001:db8::1]:12349")];
    assert!(same(&six, &[six[0], (NAME, "2001:db8::1")]));
}

#[test]
fn the_servers_word_on_browsers_may_change() {
    let says = |url| [ACME, (WEB, url)];
    assert!(same(&says("wss://a.example/"), &says("wss://b.example/")));
}

fn pinned(server_fp: &str) -> String {
    serde_json::json!({
        "v": 1, "handle": "alice", "canonical_domain": "acme.example",
        "server_fp": server_fp, "server_pk": null, "issued_at_s": null, "id_fp": "me",
    })
    .to_string()
}

#[test]
fn another_pinned_server_key_is_another_server() {
    let (own, other) = (pinned("one"), pinned("two"));
    assert!(same(&[ACME, (PIN, &own)], &[ACME, (PIN, &own)]));
    assert!(!same(&[ACME, (PIN, &own)], &[ACME, (PIN, &other)]));
    assert!(!same(&[ACME], &[ACME, (PIN, &own)]));
    assert!(!same(&[ACME, (PIN, &own)], &[ACME]));
}
