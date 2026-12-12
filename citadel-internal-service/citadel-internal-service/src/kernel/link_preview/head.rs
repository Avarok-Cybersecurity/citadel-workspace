//! What a page says about itself in its `<head>`: OpenGraph first, then Twitter cards, then
//! `<title>`.
//!
//! A scanner, not an HTML parser: it finds `<meta>` and `<title>`, skips comments, scripts and
//! styles, and stops where the body starts. Nothing is run or built, and every search moves
//! forward only, so the time taken is in proportion to the bytes read.

use super::entities::decode;

/// A page's own words, not yet made fit to show.
#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct PageHead {
    pub title: Option<String>,
    pub site_name: Option<String>,
    /// As the page wrote it: perhaps relative, perhaps not a URL at all.
    pub image: Option<String>,
}

/// What each `<meta>` this reads is for, best first within each.
const TITLES: [&str; 2] = ["og:title", "twitter:title"];
const SITES: [&str; 1] = ["og:site_name"];
const IMAGES: [&str; 5] = [
    "og:image:secure_url",
    "og:image",
    "og:image:url",
    "twitter:image",
    "twitter:image:src",
];

/// Elements whose content is not markup.
const RAW: [&str; 4] = ["script", "style", "noscript", "template"];

pub(super) fn read(html: &str) -> PageHead {
    // Byte for byte the same length, so a place found in one is the same place in the other.
    let lower = html.to_ascii_lowercase();
    let mut metas: Vec<(String, String)> = Vec::new();
    let mut title: Option<String> = None;
    let mut at = 0;
    while let Some(found) = lower[at..].find('<') {
        let start = at + found;
        let tag = &lower[start + 1..];
        if tag.starts_with("!--") {
            let Some(end) = tag.find("-->") else { break };
            at = start + 1 + end + 3;
        } else if opens(tag, "body") || opens(tag, "/head") {
            break;
        } else if opens(tag, "meta") {
            let (attributes, end) = attributes(html, &lower, start + 5);
            let value = |name: &str| attributes.iter().find(|(n, _)| n == name).map(|(_, v)| v);
            if let (Some(key), Some(content)) =
                (value("property").or(value("name")), value("content"))
            {
                metas.push((key.to_ascii_lowercase(), content.clone()));
            }
            at = end;
        } else if opens(tag, "title") && title.is_none() {
            let (_, open) = attributes(html, &lower, start + 6);
            let Some(length) = lower[open..].find("</title") else {
                break;
            };
            title = Some(decode(&html[open..open + length]));
            at = open + length + 1;
        } else if let Some(raw) = RAW.iter().find(|name| opens(tag, name)) {
            let Some(end) = tag.find(&format!("</{raw}")) else {
                break;
            };
            at = start + 1 + end + 1;
        } else {
            at = start + 1;
        }
    }
    let first = |names: &[&str]| {
        names.iter().find_map(|name| {
            let mut said = metas.iter().filter(|(key, _)| key == name);
            said.find(|(_, v)| !v.trim().is_empty())
                .map(|(_, v)| v.clone())
        })
    };
    PageHead {
        title: first(&TITLES).or(title),
        site_name: first(&SITES),
        image: first(&IMAGES),
    }
}

/// Whether `tag` (what follows a `<`, in lower case) is `name`, and not a longer name.
fn opens(tag: &str, name: &str) -> bool {
    tag.strip_prefix(name).is_some_and(|rest| {
        rest.bytes()
            .next()
            .is_none_or(|b| b.is_ascii_whitespace() || matches!(b, b'>' | b'/'))
    })
}

/// A tag's attributes from `at`, names in lower case and values decoded, and the place after
/// its `>` (which a quoted value may contain).
fn attributes(html: &str, lower: &str, mut at: usize) -> (Vec<(String, String)>, usize) {
    let bytes = html.as_bytes();
    let mut found = Vec::new();
    let skip = |mut at: usize, stop: fn(u8) -> bool| {
        while at < bytes.len() && !stop(bytes[at]) {
            at += 1;
        }
        at
    };
    loop {
        at = skip(at, |b| !b.is_ascii_whitespace() && b != b'/');
        if at >= bytes.len() || bytes[at] == b'>' {
            return (found, (at + 1).min(bytes.len()));
        }
        let name_end = skip(at + 1, |b| {
            b.is_ascii_whitespace() || matches!(b, b'=' | b'>' | b'/')
        });
        let name = lower[at..name_end].to_string();
        at = skip(name_end, |b| !b.is_ascii_whitespace());
        if bytes.get(at) != Some(&b'=') {
            continue;
        }
        at = skip(at + 1, |b| !b.is_ascii_whitespace());
        let (start, end, next) = match bytes.get(at) {
            Some(b'"') => quoted(at, skip(at + 1, |b| b == b'"')),
            Some(b'\'') => quoted(at, skip(at + 1, |b| b == b'\'')),
            _ => {
                let end = skip(at, |b| b.is_ascii_whitespace() || b == b'>');
                (at, end, end)
            }
        };
        found.push((name, decode(&html[start..end])));
        at = next.min(bytes.len());
    }
}

fn quoted(open: usize, close: usize) -> (usize, usize, usize) {
    (open + 1, close, close + 1)
}
