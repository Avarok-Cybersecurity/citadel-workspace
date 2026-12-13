//! `application/x-www-form-urlencoded`, strictly: every key at most once, `+` is a space, `%XX`
//! must be two hex digits and decode to UTF-8. Used for the pop-up link's query string and for
//! form bodies, so the app, the pop-up and the kernel read one grammar.

use std::collections::BTreeMap;
use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FormError {
    BadEscape,
    NotUtf8,
    Repeated(String),
    EmptyKey,
}

impl fmt::Display for FormError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::BadEscape => f.write_str("a % escape is not two hex digits"),
            Self::NotUtf8 => f.write_str("a value is not UTF-8"),
            Self::Repeated(key) => write!(f, "`{key}` appears more than once"),
            Self::EmptyKey => f.write_str("a parameter has no name"),
        }
    }
}

impl std::error::Error for FormError {}

fn hex(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn decode_component(text: &str) -> Result<String, FormError> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => out.push(b' '),
            b'%' => {
                let (Some(&h), Some(&l)) = (bytes.get(i + 1), bytes.get(i + 2)) else {
                    return Err(FormError::BadEscape);
                };
                let (Some(h), Some(l)) = (hex(h), hex(l)) else {
                    return Err(FormError::BadEscape);
                };
                out.push(h << 4 | l);
                i += 2;
            }
            b => out.push(b),
        }
        i += 1;
    }
    String::from_utf8(out).map_err(|_| FormError::NotUtf8)
}

/// The pairs of `text` (no leading `?`), each key once.
pub fn form_decode(text: &str) -> Result<BTreeMap<String, String>, FormError> {
    let mut map = BTreeMap::new();
    if text.is_empty() {
        return Ok(map);
    }
    for pair in text.split('&') {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        let key = decode_component(key)?;
        if key.is_empty() {
            return Err(FormError::EmptyKey);
        }
        let value = decode_component(value)?;
        if map.insert(key.clone(), value).is_some() {
            return Err(FormError::Repeated(key));
        }
    }
    Ok(map)
}

fn encode_component(text: &str, out: &mut String) {
    for b in text.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(char::from(b))
            }
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
}

/// `pairs` in the order given; spaces as `%20` so the same text works in a URL and a body.
pub fn form_encode(pairs: &[(&str, &str)]) -> String {
    let mut out = String::new();
    for (i, (key, value)) in pairs.iter().enumerate() {
        if i > 0 {
            out.push('&');
        }
        encode_component(key, &mut out);
        out.push('=');
        encode_component(value, &mut out);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encode_then_decode_is_the_identity() {
        let text = form_encode(&[
            ("grants", "profile renew"),
            ("origin", "https://a.example:8443"),
        ]);
        assert_eq!(
            text,
            "grants=profile%20renew&origin=https%3A%2F%2Fa.example%3A8443"
        );
        let map = form_decode(&text).unwrap();
        assert_eq!(map["grants"], "profile renew");
        assert_eq!(map["origin"], "https://a.example:8443");
        assert_eq!(form_decode("a=b+c").unwrap()["a"], "b c");
    }

    #[test]
    fn repeats_and_broken_escapes_are_refused() {
        assert_eq!(form_decode("a=1&a=2"), Err(FormError::Repeated("a".into())));
        assert_eq!(form_decode("a=%G1"), Err(FormError::BadEscape));
        assert_eq!(form_decode("a=%4"), Err(FormError::BadEscape));
        assert_eq!(form_decode("=x"), Err(FormError::EmptyKey));
        assert_eq!(form_decode("a=%FF"), Err(FormError::NotUtf8));
    }
}
