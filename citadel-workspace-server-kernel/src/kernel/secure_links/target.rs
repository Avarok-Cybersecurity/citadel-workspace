//! What a secure link may point at: a same-origin, in-app path to one of the app's routes.
//!
//! Checked when a link is made and again before a resolve hands it out, so a stored record that
//! somehow holds anything else is never sent to a browser to navigate to. An allowlist: the path
//! is a shareable destination of the UI's `app-destinations.json`, whose paths are its
//! `app-route-paths.json` (both read here at build time, the one list for server and UI), and
//! every byte is printable ASCII, which rules out a scheme (`javascript:` needs a path that is not
//! one of these), another origin (`//host`, `/\host`), and the tabs and newlines that URL parsers
//! strip.

use serde::Deserialize;
use std::collections::BTreeMap;
use std::sync::LazyLock;

const DESTINATIONS_JSON: &str =
    include_str!("../../../../citadel-workspaces/src/app-destinations.json");
const ROUTE_PATHS_JSON: &str =
    include_str!("../../../../citadel-workspaces/src/app-route-paths.json");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DestinationsFile {
    max_bytes: usize,
    destinations: BTreeMap<String, DestinationEntry>,
}

#[derive(Deserialize)]
struct DestinationEntry {
    shareable: bool,
}

struct Shareable {
    max_bytes: usize,
    /// Each shareable route's path, split on `/`; a `:` segment is a parameter.
    routes: Vec<Vec<String>>,
}

/// Built into the binary, so malformed files are a build defect: the first use panics, and
/// `the_destination_files_parse` fails before any build ships.
static SHAREABLE: LazyLock<Shareable> = LazyLock::new(|| {
    let file: DestinationsFile =
        serde_json::from_str(DESTINATIONS_JSON).expect("app-destinations.json is malformed");
    let paths: BTreeMap<String, serde_json::Value> =
        serde_json::from_str(ROUTE_PATHS_JSON).expect("app-route-paths.json is malformed");
    let routes = file
        .destinations
        .iter()
        .filter(|(_, entry)| entry.shareable)
        .map(|(name, _)| {
            let path = paths
                .get(name)
                .and_then(|p| p.as_str())
                .unwrap_or_else(|| panic!("app-route-paths.json has no route {name}"));
            path.split('/').map(str::to_string).collect()
        })
        .collect();
    Shareable {
        max_bytes: file.max_bytes,
        routes,
    }
});

/// The longest target accepted, in bytes.
pub fn max_target_bytes() -> usize {
    SHAREABLE.max_bytes
}

/// Why a target is refused, in words fit to show its creator.
pub fn validate_target(target: &str) -> Result<(), String> {
    let max = max_target_bytes();
    if target.is_empty() || target.len() > max {
        return Err(format!("A link target must be 1 to {max} bytes"));
    }
    if !target.bytes().all(|b| (0x21..=0x7e).contains(&b)) {
        return Err("A link target may contain only printable ASCII, no spaces".to_string());
    }
    if target.contains('\\') {
        return Err("A link target may not contain a backslash".to_string());
    }
    let path = path_of(target);
    if path.starts_with("//") || !path.starts_with('/') {
        return Err("A link target must be a path in this app".to_string());
    }
    if is_shareable_route(path) {
        if let Some(query) = query_of(target) {
            node_id_in(query)?;
        }
        return Ok(());
    }
    Err("A link may open the workspace, messages, a group or the directory only".to_string())
}

/// The node a `/workspace` target opens, when it names one (`nodeId=`). `None` for every other
/// route: messages, the directory and peer-to-peer groups are not things the server can see.
pub fn target_node_id(target: &str) -> Result<Option<String>, String> {
    if path_of(target) != "/workspace" {
        return Ok(None);
    }
    match query_of(target) {
        Some(query) => node_id_in(query),
        None => Ok(None),
    }
}

fn path_of(target: &str) -> &str {
    let end = target.find(['?', '#']).unwrap_or(target.len());
    &target[..end]
}

fn query_of(target: &str) -> Option<&str> {
    let start = target.find('?')? + 1;
    let rest = &target[start..];
    let end = rest.find('#').unwrap_or(rest.len());
    Some(&rest[..end])
}

fn is_shareable_route(path: &str) -> bool {
    let segments: Vec<&str> = path.split('/').collect();
    SHAREABLE.routes.iter().any(|route| {
        route.len() == segments.len()
            && route.iter().zip(&segments).all(|(part, actual)| {
                if part.starts_with(':') {
                    is_parameter(actual)
                } else {
                    part == actual
                }
            })
    })
}

/// One path segment of ASCII letters, digits and `- _ . %`, never `.` or `..`.
fn is_parameter(segment: &str) -> bool {
    !segment.is_empty()
        && segment
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'%'))
        && segment != "."
        && segment != ".."
}

/// The decoded `nodeId` of a query, refusing a query that names more than one.
fn node_id_in(query: &str) -> Result<Option<String>, String> {
    let mut found = None;
    for pair in query.split('&') {
        let Some(value) = pair.strip_prefix("nodeId=") else {
            continue;
        };
        if found.is_some() {
            return Err("A link target may name one space only".to_string());
        }
        let decoded = percent_decode(value)?;
        if decoded.is_empty() {
            return Err("A link target names an empty space".to_string());
        }
        found = Some(decoded);
    }
    Ok(found)
}

fn percent_decode(value: &str) -> Result<String, String> {
    let bad = || "A link target has a malformed escape".to_string();
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' => {
                let hex = value.get(i + 1..i + 3).ok_or_else(bad)?;
                // `from_str_radix` alone takes a leading `+`, which no escape has.
                if !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return Err(bad());
                }
                out.push(u8::from_str_radix(hex, 16).map_err(|_| bad())?);
                i += 3;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8(out).map_err(|_| bad())
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_destination_files_parse() {
        assert!(super::SHAREABLE.routes.len() >= 4);
        assert!(super::max_target_bytes() > 0);
    }
}
