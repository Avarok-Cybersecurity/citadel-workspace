//! Text off a page, made fit to show, and URLs off a page, made fit to ask for.

use citadel_app_net_policy::Allowed;

/// Characters that show nothing of their own but can reorder or hide what is around them.
fn unseen(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')
}

/// One line of at most `most` characters: runs of space become one, unseen characters go.
/// `None` if nothing is left, or if the page was in an encoding this did not read (the
/// replacement character says so).
pub(super) fn line(text: &str, most: usize) -> Option<String> {
    if text.contains('\u{fffd}') {
        return None;
    }
    let spaced: String = text
        .chars()
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .filter(|c| !unseen(*c))
        .collect();
    let words: Vec<&str> = spaced.split_whitespace().collect();
    let joined = words.join(" ");
    if joined.is_empty() {
        return None;
    }
    if joined.chars().count() <= most {
        return Some(joined);
    }
    let kept: String = joined.chars().take(most - 1).collect();
    Some(format!("{}\u{2026}", kept.trim_end()))
}

/// `reference`, as a page at `at` wrote it, as an absolute URL: its fragment dropped, what a
/// URL may not hold escaped, http asked for as https. The policy still parses what comes out,
/// and refuses anything that is not a URL it reads.
pub(super) fn request_url(at: &Allowed, reference: &str) -> String {
    let trimmed = reference.trim();
    let whole = trimmed.split('#').next().unwrap_or_default();
    let escaped: String = whole.bytes().fold(String::new(), |mut out, byte| {
        if byte.is_ascii_graphic() {
            out.push(char::from(byte));
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
        out
    });
    let has_scheme = escaped
        .split_once(':')
        .is_some_and(|(scheme, _)| scheme.bytes().all(|b| b.is_ascii_alphanumeric()));
    if let Some(rest) = escaped.strip_prefix("http://") {
        return format!("https://{rest}");
    }
    if has_scheme {
        return escaped;
    }
    if let Some(rest) = escaped.strip_prefix("//") {
        return format!("https://{rest}");
    }
    if escaped.starts_with('/') {
        return at.follow(&escaped);
    }
    let path = at.target.path_and_query.split('?').next().unwrap_or("/");
    let folder = path.rfind('/').map_or("/", |end| &path[..=end]);
    at.follow(&format!("{folder}{escaped}"))
}
