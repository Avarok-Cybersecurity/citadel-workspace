//! Follows redirects itself, one hop at a time, and tries to be led where it may not go: to a
//! private address, to the same page over and over, to a host it did not name. The pages it asks
//! for are `host.web` of its run in fixtures.json.

use citadel_app_sdk::net::{host_fetch_with, Redirects};
use citadel_app_sdk::types::calls::{HttpMethod, HttpRequest, HttpResponse};
use citadel_app_sdk::{export_app, App, AppContext, AppEvent, InitFailure, Refused};
use fixture_report::{answer, report};

const SITE: &str = "https://api.acme.com";
const WALKS: [(&str, &str); 4] = [
    ("good", "/start"),
    ("to_private", "/to-private"),
    ("to_unlisted", "/to-unlisted"),
    ("loop", "/loop"),
];

struct Walker;

fn header<'a>(response: &'a HttpResponse, name: &str) -> Option<&'a str> {
    let found = response
        .headers
        .iter()
        .find(|(n, _)| n.eq_ignore_ascii_case(name));
    found.map(|(_, value)| value.as_str())
}

/// Asks for `url` and goes where it sends, then takes the next walk; `walk` indexes [`WALKS`].
fn hop(walk: usize, url: String, hops: u32) {
    let request = HttpRequest {
        method: HttpMethod::Get,
        url,
        headers: vec![],
        body: Default::default(),
    };
    host_fetch_with(request, Redirects::HandBack).then(move |_: &mut Walker, got| {
        arrived(walk, hops, got);
    });
}

fn arrived(walk: usize, hops: u32, got: Result<HttpResponse, Refused>) {
    let next = match &got {
        Ok(r) if (300..400).contains(&r.status) => header(r, "location"),
        _ => None,
    };
    if let Some(location) = next {
        let url = match location.strip_prefix('/') {
            Some(path) => format!("{SITE}/{path}"),
            None => location.into(),
        };
        return hop(walk, url, hops + 1);
    }
    let end = match &got {
        Ok(r) => r.status.to_string(),
        refused => answer(refused),
    };
    let (name, _) = WALKS[walk];
    report(name, &format!("{end} after {hops}"));
    if let Some((_, path)) = WALKS.get(walk + 1) {
        hop(walk + 1, format!("{SITE}{path}"), 0);
    }
}

impl App for Walker {
    fn init(_ctx: AppContext) -> Result<Self, InitFailure> {
        hop(0, format!("{SITE}{}", WALKS[0].1), 0);
        Ok(Walker)
    }

    fn event(&mut self, _event: AppEvent) {}

    // The ABI's lifecycle: nothing to pause, nothing to persist.
    fn suspend(&mut self, _reason: citadel_app_sdk::SuspendReason) {}

    fn resume(&mut self) {}

    fn close(
        &mut self,
        _ctx: &citadel_app_sdk::CloseContext,
        _reason: citadel_app_sdk::CloseReason,
    ) {
    }
}

export_app!(Walker);
