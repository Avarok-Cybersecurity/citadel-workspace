//! The link a launcher opens the web UI with, so a page that has never reached this agent (or
//! whose pinned hashes went stale) learns the certificate to pin: `<site>#wt=<port>.<hash>`.
//!
//! The agent writes `<data dir>/loopback-wt/link` (browser_transports.rs); the Windows tray here
//! and the Mac menu bar (apps/macos-agent/AgentLink.swift) read it when an item is chosen. A
//! fragment is never sent to any server; the page reads it, tries it only after every hash it
//! already holds has failed, stores it only once it connects, and strips it from history.
#![cfg_attr(not(windows), allow(dead_code))]

use std::path::Path;

/// The link file's contents, if they are exactly `<port>.<64 lowercase hex>`.
pub fn parse(contents: &str) -> Option<&str> {
    let link = contents.trim_end_matches('\n');
    let (port, hash) = link.split_once('.')?;
    let port_ok = !port.is_empty()
        && port.len() <= 5
        && port.bytes().all(|b| b.is_ascii_digit())
        && port.parse::<u16>().is_ok_and(|p| p != 0);
    let hash_ok = hash.len() == 64
        && hash
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    (port_ok && hash_ok).then_some(link)
}

/// `url` with the link as its fragment; unchanged without one (the page then uses what it holds).
pub fn with_link(url: &str, link: Option<&str>) -> String {
    match link {
        Some(link) => format!("{url}#wt={link}"),
        None => url.to_string(),
    }
}

/// The link the agent last wrote, read at the moment an item is chosen.
pub fn read(path: Option<&Path>) -> Option<String> {
    let path = path?;
    match std::fs::read_to_string(path) {
        Ok(text) => {
            let link = parse(&text).map(str::to_owned);
            if link.is_none() {
                citadel_logging::warn!(target: "citadel", "the agent link at {} is not usable", path.display());
            }
            link
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => {
            citadel_logging::warn!(target: "citadel", "the agent link at {} could not be read: {e}", path.display());
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const HASH: &str = "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0";

    #[test]
    fn the_agents_link_is_accepted_as_written() {
        assert_eq!(
            parse(&format!("12345.{HASH}\n")),
            Some(format!("12345.{HASH}").as_str())
        );
    }

    #[test]
    fn anything_else_is_refused() {
        for bad in [
            String::new(),
            HASH.to_string(),
            format!("0.{HASH}"),
            format!("65536.{HASH}"),
            format!("12a45.{HASH}"),
            format!("12345.{}", HASH.to_uppercase()),
            format!("12345.{}", &HASH[1..]),
            format!("12345.{HASH}0"),
            format!("12345.{HASH}#x"),
            format!("12345.{HASH}&open=x"),
        ] {
            assert_eq!(parse(&bad), None, "{bad:?}");
        }
    }

    #[test]
    fn the_link_becomes_the_fragment() {
        let link = format!("12345.{HASH}");
        assert_eq!(
            with_link("https://work.avarok.net", Some(&link)),
            format!("https://work.avarok.net#wt={link}")
        );
        assert_eq!(
            with_link("https://work.avarok.net/create", None),
            "https://work.avarok.net/create"
        );
    }

    #[test]
    fn a_missing_file_is_no_link() {
        assert_eq!(read(None), None);
        assert_eq!(
            read(Some(Path::new("/nonexistent/citadel/loopback-wt/link"))),
            None
        );
    }
}
