//! A row in the words of the log, and what the person is told when accounts were taken in. Pure.

use crate::kernel::resume::watch::OPEN_SIGN_IN;
use citadel_internal_service_types::{
    NativeNotice, NoticeKind, NoticeTarget, RecordCopy, RecordCopyOutcome,
};

fn who(origin: Option<&str>) -> String {
    match origin {
        Some(origin) => origin.to_string(),
        None => "a program that named no address".to_string(),
    }
}

pub(crate) fn line(copy: &RecordCopy) -> String {
    let who = who(copy.origin.as_deref());
    let client = copy.user_agent.as_deref().unwrap_or("not said");
    match &copy.outcome {
        RecordCopyOutcome::Lent => format!("lent to {who} (client: {client:?})"),
        RecordCopyOutcome::Taken => format!("taken in from {who} (client: {client:?})"),
        RecordCopyOutcome::Refused {
            reason,
            detail,
            taking,
        } => {
            let what = match taking {
                true => "records offered by",
                false => "a copy asked for by",
            };
            format!("refused: {what} {who} ({reason:?}, {detail:?}; client: {client:?})")
        }
    }
}

/// An account that was taken in, as the notice names it.
pub(crate) struct Taken {
    pub cid: u64,
    pub username: String,
    pub server_host: Option<String>,
}

/// `None` when no account came with the records.
pub(crate) fn notice(taken: &[Taken], origin: Option<&str>) -> Option<NativeNotice> {
    let first = taken.first()?;
    let names: Vec<&str> = taken.iter().map(|one| one.username.as_str()).collect();
    let title = match taken.len() {
        1 => "An account was handed to Citadel Agent".to_string(),
        many => format!("{many} accounts were handed to Citadel Agent"),
    };
    Some(NativeNotice {
        cid: first.cid,
        kind: NoticeKind::App,
        title,
        body: format!(
            "A page at {} handed over {}. If you weren't using that page, remove what you don't \
             know from this device.",
            who(origin),
            names.join(", ")
        ),
        target: NoticeTarget {
            account: first.username.clone(),
            server_host: first.server_host.clone(),
            open: OPEN_SIGN_IN.to_string(),
        },
        id: Some("accounts-taken-in".to_string()),
        request_id: None,
    })
}
