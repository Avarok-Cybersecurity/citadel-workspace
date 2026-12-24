//! Browser WebTransport datagrams: the budget a browser is held to, and which engine a page runs
//! in. Browsers misreport their datagram limit both ways (Chromium states 1,024 and carries
//! 1,200; WebKit states 65,535), so the budget is a fixed number, proven by the pre-connect's
//! full-size probe (`packet_processor::preconnect_datagrams`), never the browser's.
#![cfg_attr(not(target_family = "wasm"), allow(dead_code))]

/// The size of every browser datagram, and of the probe that proves a path carries it.
pub const BROWSER_DATAGRAM_BUDGET: usize = 1200;

/// A page's browser engine, as far as its datagrams go.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BrowserEngine {
    Chromium,
    WebKit,
    Gecko,
    Other,
}

/// The browser engines whose WebTransport datagrams were measured to carry a full-size datagram
/// (plan 15 §15.5), beside `WT_DATAGRAMS_BY_DEFAULT`: a client in any other browser takes none
/// and keeps the punch or the reliable path. An engine joins once a measurement says it may.
pub const WT_DATAGRAM_ENGINES: &[BrowserEngine] = &[
    BrowserEngine::Chromium,
    BrowserEngine::WebKit,
    BrowserEngine::Gecko,
];

/// Whether a page whose `navigator.userAgent` is `user_agent` takes WebTransport datagrams.
pub fn engine_takes_wt_datagrams(user_agent: &str) -> bool {
    WT_DATAGRAM_ENGINES.contains(&engine_of(user_agent))
}

/// The engine a `navigator.userAgent` names. Every iOS browser is WebKit, whatever it calls
/// itself; Edge and Opera are Chromium.
pub fn engine_of(user_agent: &str) -> BrowserEngine {
    let ios = user_agent.contains("iPhone") || user_agent.contains("iPad");
    if ios {
        BrowserEngine::WebKit
    } else if user_agent.contains("Firefox/") {
        BrowserEngine::Gecko
    } else if user_agent.contains("Chrome/") || user_agent.contains("Chromium/") {
        BrowserEngine::Chromium
    } else if user_agent.contains("AppleWebKit/") {
        BrowserEngine::WebKit
    } else {
        BrowserEngine::Other
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_engine_is_told_by_its_user_agent() {
        let chrome = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
        let edge = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
        let safari = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.4 Safari/605.1.15";
        let firefox =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.7; rv:133.0) Gecko/20100101 Firefox/133.0";
        let chrome_ios = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1";
        let firefox_ios = "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15";
        assert_eq!(engine_of(chrome), BrowserEngine::Chromium);
        assert_eq!(engine_of(edge), BrowserEngine::Chromium);
        assert_eq!(engine_of(safari), BrowserEngine::WebKit);
        assert_eq!(engine_of(firefox), BrowserEngine::Gecko);
        assert_eq!(engine_of(chrome_ios), BrowserEngine::WebKit);
        assert_eq!(engine_of(firefox_ios), BrowserEngine::WebKit);
        assert_eq!(engine_of("node"), BrowserEngine::Other);
    }
}
