use super::*;
use std::collections::HashMap;

const HOST: Place = ("_AGENT_SERVER_HOST", "host");
const ACME: (Place, &str) = (HOST, "acme.example:12349");
const AT_ACME: &str = "wss://acme.example/";
const ELSEWHERE: &str = "wss://other.example/";

fn record(entries: &[(Place, &str)]) -> ByteMap {
    let mut map = HashMap::new();
    for (place, value) in entries {
        put(&mut map, *place, Some(value.as_bytes().to_vec()));
    }
    map
}

/// The record that is taken, where this device has `own` and is given `theirs`.
fn taken(own: &[(Place, &str)], theirs: &[(Place, &str)]) -> (Web, ByteMap) {
    let mut taken = record(theirs);
    let (web, changed) = keep_own_word(&record(own), &mut taken);
    assert_eq!(changed, taken != record(theirs));
    (web, taken)
}

fn holds(map: &ByteMap, place: Place, value: &str) -> bool {
    at(map, place).map(Vec::as_slice) == Some(value.as_bytes())
}

#[test]
fn what_an_older_copy_lacks_stays_as_it_is_here() {
    let own = [ACME, (NAME, "acme.example")];
    let (_, taken) = taken(&own, &[ACME]);
    assert!(holds(&taken, NAME, "acme.example"));
}

#[test]
fn where_browsers_go_stays_as_the_server_said_here() {
    for theirs in [vec![ACME], vec![ACME, (WEB, ELSEWHERE)]] {
        let (web, taken) = taken(&[ACME, (WEB, AT_ACME)], &theirs);
        assert_eq!(web, Web::AsHere);
        assert!(holds(&taken, WEB, AT_ACME));
    }
}

#[test]
fn without_one_here_only_one_at_the_accounts_host_is_taken() {
    let (web, map) = taken(&[ACME], &[ACME, (WEB, AT_ACME)]);
    assert_eq!(web, Web::Taken);
    assert!(holds(&map, WEB, AT_ACME));
    for url in [
        ELSEWHERE,
        "ws://acme.example/",
        "wss://acme.example.net/",
        "x",
    ] {
        let (web, map) = taken(&[ACME], &[ACME, (WEB, url)]);
        assert_eq!(web, Web::Dropped, "{url}");
        assert!(at(&map, WEB).is_none(), "{url}");
    }
    assert_eq!(
        taken(&[], &[(WEB, AT_ACME)]).0,
        Web::Dropped,
        "no host saved"
    );
}
