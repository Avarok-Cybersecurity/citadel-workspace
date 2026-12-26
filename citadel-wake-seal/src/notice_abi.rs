//! The notice check's raw export: `wake_open_notice` verifies a notice (`citadel_wake_notice::Notice::open`) and
//! writes what it says as JSON for the host, or returns why not: -5 an output buffer too small,
//! -6 malformed, -7 an unknown version, -8 a bad signature, -9 another device's, -10 expired.

use citadel_wake_notice::{Notice, NoticeBody, NoticeRefused, WakeKind};
use std::fmt::Write;

fn refused(why: NoticeRefused) -> i32 {
    match why {
        NoticeRefused::Malformed => -6,
        NoticeRefused::UnknownVersion => -7,
        NoticeRefused::BadSignature => -8,
        NoticeRefused::OtherDevice => -9,
        NoticeRefused::Expired => -10,
    }
}

/// `text` as a JSON string.
fn quoted(out: &mut String, text: &str) {
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 || c == '\u{2028}' || c == '\u{2029}' => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn field(out: &mut String, name: &str, value: &str) {
    out.push(',');
    quoted(out, name);
    out.push(':');
    quoted(out, value);
}

/// The notice as JSON: every number as a decimal string, since a u64 does not fit a JS number.
pub(crate) fn json(notice: &Notice) -> String {
    let mut out = String::from("{\"version\":2");
    let kind = match &notice.body {
        NoticeBody::Wake {
            kind: WakeKind::Basic,
            ..
        } => "Basic",
        NoticeBody::Wake {
            kind: WakeKind::Persistent,
            ..
        } => "Persistent",
        NoticeBody::Wake {
            kind: WakeKind::Call,
            ..
        } => "Call",
        NoticeBody::MailboxCatchUp { .. } => "MailboxCatchUp",
    };
    field(&mut out, "kind", kind);
    field(&mut out, "issuedAtMs", &notice.issued_at_ms.to_string());
    field(&mut out, "expiresAtMs", &notice.expires_at_ms.to_string());
    field(&mut out, "server", &notice.server);
    field(&mut out, "account", &notice.account);
    field(&mut out, "deviceId", &notice.device_id);
    match &notice.body {
        NoticeBody::Wake {
            sender,
            sender_name,
            token,
            text_digest,
            ..
        } => {
            field(&mut out, "sender", sender);
            field(&mut out, "senderName", sender_name);
            field(&mut out, "token", token);
            out.push_str(if text_digest.is_some() {
                ",\"hasText\":true"
            } else {
                ",\"hasText\":false"
            });
        }
        NoticeBody::MailboxCatchUp { up_to } => field(&mut out, "upTo", &up_to.to_string()),
    }
    out.push('}');
    out
}

/// # Safety
/// As `abi::bytes`/`abi::write`. `now_ms` is a whole number of milliseconds, as JS has it.
#[no_mangle]
pub unsafe extern "C" fn wake_open_notice(
    vk: *const u8,
    vk_len: usize,
    notice: *const u8,
    notice_len: usize,
    device: *const u8,
    device_len: usize,
    now_ms: f64,
    out: *mut u8,
    cap: usize,
) -> i32 {
    let Ok(device) = std::str::from_utf8(crate::abi::bytes(device, device_len)) else {
        return refused(NoticeRefused::OtherDevice);
    };
    let now = if now_ms.is_finite() && now_ms >= 0.0 {
        now_ms as u64
    } else {
        u64::MAX
    };
    match Notice::open(
        crate::abi::bytes(notice, notice_len),
        crate::abi::bytes(vk, vk_len),
        device,
        now,
    ) {
        Ok(opened) => crate::abi::write(out, cap, json(&opened).as_bytes()),
        Err(why) => refused(why),
    }
}
