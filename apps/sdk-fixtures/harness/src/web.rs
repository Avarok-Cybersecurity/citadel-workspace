//! What `net.host` reaches in a run: the pages fixtures.json lists, as the agent would answer for
//! them. Redirects are handed back; no fixture asks for one to be followed.

use citadel_app_sdk_types::calls::HttpResponse;
use citadel_app_sdk_types::Refused;
use serde::Deserialize;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Default, Deserialize)]
pub struct Web {
    /// Requests the run may make.
    rate: u32,
    /// Where each URL redirects to; `None` answers 200.
    pages: BTreeMap<String, Option<String>>,
}

impl Web {
    pub(crate) fn hop(&mut self, url: &str) -> Result<HttpResponse, Refused> {
        let Some(page) = self.pages.get(url) else {
            return Err(Refused::Policy("denied".into()));
        };
        let Some(left) = self.rate.checked_sub(1) else {
            return Err(Refused::Limit("rate".into()));
        };
        self.rate = left;
        let location = page.iter().map(|to| ("location".into(), to.clone()));
        Ok(HttpResponse {
            status: if page.is_some() { 302 } else { 200 },
            headers: location.collect(),
            body: Default::default(),
        })
    }
}
