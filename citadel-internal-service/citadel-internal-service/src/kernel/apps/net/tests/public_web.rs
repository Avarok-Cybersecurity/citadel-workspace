//! `net.host.public` end to end: a site nobody listed is opened, and everything that is not one
//! is refused before anything connects. What comes after the first answer: public_web_hops.rs.

use super::super::body::Fetched;
use super::super::public_web::workspace_places;
use super::*;
use citadel_app_net_policy::Network;
use citadel_internal_service_types::{AppFetchRefusal, AppFetchUnavailable};

pub(super) const SITE: &str = "93.184.216.34";
pub(super) type Answer = Result<Fetched, AppFetchRefusal>;

/// What the server allows and the page asks, each `(hosts, private, public)`.
pub(super) type Reaches<'a> = (&'a [&'a str], bool, bool);
pub(super) const PUBLIC: Reaches<'static> = (&[], false, true);

pub(super) fn world_granting((hosts, private, public): Reaches<'_>) -> World {
    let mut w = world();
    w.workspace = workspace_places(Some("chat.acme.example:12349"), "104.16.1.2:443");
    let mut granted = server_grant(APP, hosts, private);
    granted.public = public;
    w.server.approve(&key().install_id, Some(granted));
    w
}

impl World {
    async fn ask(&self, (hosts, private, public): Reaches<'_>, request: &AppHttpRequest) -> Answer {
        let mut asked = grant(private, hosts);
        asked.public = public;
        let key = key();
        let mut input = self.input(&key, APP, &asked, request);
        input.hand_back_redirects = true;
        self.net.fetch(input, deadline()).await
    }

    pub(super) async fn open_site(&self, url: &str) -> Answer {
        self.ask(PUBLIC, &get(url)).await
    }
}

pub(super) async fn refused(w: &World, url: &str) {
    let before = w.connector.attempts().len();
    let answer = w.open_site(url).await.map(|_| ());
    assert_eq!(answer, Err(AppFetchRefusal::Policy), "{url}");
    assert_eq!(
        w.connector.attempts().len(),
        before,
        "{url}: it was connected to"
    );
}

#[tokio::test]
async fn a_site_nobody_listed_is_opened_with_nothing_added() {
    let w = world_granting(PUBLIC);
    w.resolver.answer("example.com", &[SITE]);
    let fetched = w.open_site("https://example.com/a?b=c").await;
    assert_eq!(fetched.expect("opened").status, 200);
    let attempts = w.connector.attempts();
    let [attempt] = attempts.as_slice() else {
        panic!("{attempts:?}")
    };
    assert_eq!(attempt.url, "https://example.com:443/a?b=c");
    assert_eq!(attempt.connect, [format!("{SITE}:443").parse().unwrap()]);
    let accept = ("accept".to_string(), "application/json".to_string());
    assert_eq!(
        attempt.headers,
        [accept],
        "the agent added or changed a header"
    );
}

/// The page asks and the server allows, or it is not there: neither alone is enough.
#[tokio::test]
async fn it_takes_the_page_and_the_server_both() {
    let listed: Reaches<'_> = (&["api.acme.com"], true, false);
    for (server, page) in [(listed, PUBLIC), (PUBLIC, listed), (listed, listed)] {
        let w = world_granting(server);
        w.resolver.answer("example.com", &[SITE]);
        let answer = w.ask(page, &get("https://example.com/")).await;
        assert_eq!(answer, Err(AppFetchRefusal::Policy), "{server:?} {page:?}");
        assert!(w.resolver.lookups.lock().is_empty());
    }
}

/// Also with the private network allowed for the hosts the app lists: that is theirs alone.
#[tokio::test]
async fn an_address_that_is_no_public_site_is_never_connected_to() {
    let both: Reaches<'_> = (&["nas.lan:5000"], true, true);
    for address in [
        "127.0.0.1",
        "::1",
        "10.1.2.3",
        "172.16.0.9",
        "192.168.1.1",
        "169.254.10.10",
        "fe80::1",
        "fc00::5",
        "100.64.0.1",
        "169.254.169.254",
        "100.100.100.200",
        "fd00:ec2::254",
        "::ffff:10.0.0.1",
        "64:ff9b::a00:5",
        "2002:7f00:1::",
        "0.0.0.0",
        "224.0.0.1",
    ] {
        for reaches in [PUBLIC, both] {
            let w = world_granting(reaches);
            w.resolver.answer("example.com", &[SITE, address]);
            let answer = w.ask(reaches, &get("https://example.com/")).await;
            assert_eq!(answer, Err(AppFetchRefusal::Policy), "{address}");
            assert!(w.connector.attempts().is_empty(), "{address}");
        }
    }
    // Control: the listed host does reach the private network, over http, in the same install.
    let w = world_granting(both);
    w.resolver.answer("nas.lan", &["192.168.1.1"]);
    let nas = w.ask(both, &get("http://nas.lan:5000/")).await;
    assert_eq!(nas.expect("listed").status, 200);
}

#[tokio::test]
async fn the_computer_and_its_networks_are_refused_by_their_public_addresses() {
    let w = world_granting(PUBLIC);
    let home = Network {
        address: "2001:4860:1:2::7".parse().unwrap(),
        prefix: 64,
    };
    *w.attached.0.lock() = Some(vec![home]);
    w.resolver.answer("printer.example", &["2001:4860:1:2::99"]);
    w.resolver.answer("me.example", &["2001:4860:1:2::7"]);
    w.resolver
        .answer("neighbour.example", &["2001:4860:1:3::99"]);
    refused(&w, "https://printer.example/").await;
    refused(&w, "https://me.example/").await;
    let neighbour = w.open_site("https://neighbour.example/").await;
    assert!(neighbour.is_ok(), "another network's address");
    // The computer moves to that network: what was a site is now at home.
    *w.attached.0.lock() = Some(vec![Network {
        address: "2001:4860:1:3::1".parse().unwrap(),
        prefix: 64,
    }]);
    refused(&w, "https://neighbour.example/").await;
}

/// Not knowing the computer's networks is no answer, never a way through.
#[tokio::test]
async fn nothing_is_opened_while_the_networks_cannot_be_read() {
    let w = world_granting(PUBLIC);
    w.resolver.answer("example.com", &[SITE]);
    *w.attached.0.lock() = None;
    let why = AppFetchRefusal::Unavailable(AppFetchUnavailable::Network);
    assert_eq!(w.open_site("https://example.com/").await, Err(why));
    assert!(w.connector.attempts().is_empty());
}

#[tokio::test]
async fn the_workspace_the_page_and_the_agent_are_refused_by_name() {
    let w = world_granting(PUBLIC);
    for host in [
        "chat.acme.example",
        "api.chat.acme.example",
        PAGE,
        "files.acme.work.avarok.net",
        "local.avarok.net",
    ] {
        w.resolver.answer(host, &[SITE]);
        refused(&w, &format!("https://{host}/")).await;
    }
    assert!(w.resolver.lookups.lock().is_empty(), "looked up");
    w.resolver.answer("acme.example", &[SITE]);
    assert!(w.open_site("https://acme.example/").await.is_ok());
}

#[tokio::test]
async fn only_https_and_never_the_agents_port() {
    for url in [
        "http://example.com/",
        "https://example.com:12345/",
        "https://example.com:22/",
        "https://user:pass@example.com/",
        "https://127.0.0.1/",
        "https://[::1]/",
        "file:///etc/passwd",
    ] {
        let w = world_granting(PUBLIC);
        w.resolver.answer("example.com", &[SITE]);
        refused(&w, url).await;
    }
    // The port this agent is bound to, where it is one a site could be on.
    let mut w = world_on_port(8443);
    let mut granted = server_grant(APP, &[], false);
    granted.public = true;
    w.server.approve(&key().install_id, Some(granted));
    w.workspace = Ok(Default::default());
    w.resolver.answer("example.com", &[SITE]);
    refused(&w, "https://example.com:8443/").await;
    assert!(w.open_site("https://example.com/").await.is_ok());
}

/// The app's own words about who asks are refused; towards a host it lists they are its to send.
#[tokio::test]
async fn no_credential_goes_to_a_site_nobody_listed() {
    let both: Reaches<'_> = (&["api.acme.com"], false, true);
    for name in ["cookie", "authorization", "x-user"] {
        let w = world_granting(both);
        for host in ["example.com", "api.acme.com"] {
            w.resolver.answer(host, &[SITE]);
        }
        let asking = |url: &str| {
            let mut request = get(url);
            request.headers[0].name = name.into();
            request
        };
        let site = w.ask(both, &asking("https://example.com/")).await;
        assert_eq!(site, Err(AppFetchRefusal::Policy), "{name}");
        assert!(w.connector.attempts().is_empty(), "{name}");
        let listed = w.ask(both, &asking("https://api.acme.com/")).await;
        assert!(listed.is_ok(), "{name}");
    }
}

#[tokio::test]
async fn a_cookie_a_site_sets_is_not_shown() {
    let w = world_granting(PUBLIC);
    w.resolver.answer("example.com", &[SITE]);
    let mut reply = ok(b"hi");
    reply.headers.push(("set-cookie".into(), "id=7".into()));
    w.connector.reply(reply);
    let fetched = w.open_site("https://example.com/").await.expect("opened");
    assert!(fetched.headers.iter().all(|h| h.name != "set-cookie"));
}

/// A session that says neither its host nor an address has nothing to refuse by. A listed host
/// needs none of it, and is still reached.
#[tokio::test]
async fn nothing_is_opened_while_the_workspaces_own_places_are_unknown() {
    let mut w = world_granting((&["api.example.com"], false, true));
    w.resolver.answer("example.com", &[SITE]);
    w.resolver.answer("api.example.com", &[SITE]);
    w.workspace = workspace_places(None, "");
    let asked: Reaches<'_> = (&["api.example.com"], false, true);
    let site = w.ask(asked, &get("https://example.com/")).await;
    let why = AppFetchRefusal::Unavailable(AppFetchUnavailable::Network);
    assert_eq!(site, Err(why));
    assert!(w.connector.attempts().is_empty());
    let listed = w.ask(asked, &get("https://api.example.com/")).await;
    assert_eq!(listed.expect("listed").status, 200);
}
