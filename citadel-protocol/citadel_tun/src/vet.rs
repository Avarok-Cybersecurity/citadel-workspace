//! The privileged side's check of the egress table's text: exactly one `table inet citadel_vpn`
//! block of the renderer's shape, whoever produced it.

use citadel_vpn::ruleset::TABLE;

use crate::egress::EgressError;

/// Refuses any text that is not one table of the renderer's shape: the privileged side never
/// passes on text it did not expect, whoever produced it.
pub fn vet_table(text: &str) -> Result<(), EgressError> {
    let head = format!("table inet {TABLE} {{\n");
    if !text.starts_with(&head) {
        return Err(EgressError::Malformed("not the citadel_vpn table"));
    }
    if !text
        .bytes()
        .all(|b| b == b'\n' || (0x20..0x7f).contains(&b))
    {
        return Err(EgressError::Malformed("a byte outside printable ASCII"));
    }
    for word in ["include", "flush", "delete", "define", "$", ";;", "#"] {
        if text.contains(word) {
            return Err(EgressError::Malformed(
                "a statement the renderer never writes",
            ));
        }
    }
    if text.matches("table ").count() != 1 {
        return Err(EgressError::Malformed("more than one table"));
    }
    let body = text.trim_end();
    let mut depth = 0usize;
    for (i, b) in body.bytes().enumerate() {
        match b {
            b'{' => depth += 1,
            b'}' => {
                depth = depth
                    .checked_sub(1)
                    .ok_or(EgressError::Malformed("unbalanced braces"))?;
                if depth == 0 && i + 1 != body.len() {
                    return Err(EgressError::Malformed("text after the table"));
                }
            }
            _ => {}
        }
    }
    if depth != 0 {
        return Err(EgressError::Malformed("unbalanced braces"));
    }
    let quoted_ok = text.split('"').skip(1).step_by(2).all(|name| {
        (1..=15).contains(&name.len())
            && name
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    });
    if !quoted_ok || !text.matches('"').count().is_multiple_of(2) {
        return Err(EgressError::Malformed(
            "a quoted value that is not a device name",
        ));
    }
    Ok(())
}
