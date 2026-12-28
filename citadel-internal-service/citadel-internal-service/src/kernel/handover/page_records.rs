//! What a person made in another version of an account, added to the one that runs here: files of
//! the scratchpad, pictures and documents kept in the account's own values by the page. Nothing
//! here is replaced. Pure.
//!
//! A document both changed cannot be put together without its engine. The other version is kept
//! beside this one, and the page brings it in when the document is opened, as it does another
//! window's (citadel-workspaces lib/cdoc/chat):
//!
//!   `cdoc-chat:<account>:<doc>#beside`                    the versions beside it, a digest a line
//!   `cdoc-chat:<account>:<doc>#beside-<digest>-base`      that version's `#base`, as it was
//!   `cdoc-chat:<account>:<doc>#beside-<digest>-pending`   and its `#pending`
//!
//! A version is named by its bytes, so removing one never removes another written since. Only the
//! agent writes the list; a version it names and that is not there has been brought in.

use crate::kernel::apps::settings::AGENT_KEY_PREFIX;
use crate::kernel::received_files::RECEIVED_KEY_PREFIX;
use citadel_internal_service_connector::messenger::queue_row::row_prefix;
use intersession_layer_messaging::QueueKind;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub(super) type Rows = HashMap<String, Vec<u8>>;

/// Of one document. One past it is not added, and the whole record is kept instead (set_by.rs).
const MOST_BESIDE: usize = 8;
/// What seals the page's documents at rest: missing it adds, another one stays as it is.
const AT_REST: &str = "cdoc-collab/at-rest-root/v1";
/// What a page remembers of itself, which this agent's own stands for.
const REMEMBERED: [&str; 4] = [
    "chat-recent:",
    "p2p_auto_accept_registrations",
    "p2p_paused_peer_",
    "welcome_shown",
];

#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct Merged {
    pub add: Vec<(String, Vec<u8>)>,
    /// Keys whose value is there, not here, and not added.
    pub left: Vec<String>,
}

/// A document's stored parts.
type Parts<'a> = (Option<&'a Vec<u8>>, Option<&'a Vec<u8>>);

fn digest_of((base, pending): Parts) -> String {
    let mut hash = Sha256::new();
    for part in [base, pending] {
        hash.update([u8::from(part.is_some())]);
        let bytes = part.map(Vec::as_slice).unwrap_or_default();
        hash.update((bytes.len() as u64).to_be_bytes());
        hash.update(bytes);
    }
    hex::encode(hash.finalize())
}

fn parts<'a>(rows: &'a Rows, at: &str) -> Parts<'a> {
    (
        rows.get(&format!("{at}base")),
        rows.get(&format!("{at}pending")),
    )
}

fn listed(rows: &Rows, doc: &str) -> Vec<String> {
    let list = rows.get(&format!("{doc}#beside"));
    let list = list.and_then(|list| std::str::from_utf8(list).ok());
    list.unwrap_or_default()
        .lines()
        .map(str::to_string)
        .collect()
}

/// Whether the key is of what runs the account, which this agent's own values are.
fn runs(cid: u64, key: &str) -> bool {
    let state = [
        "expired_through",
        "ilm_fanouts",
        "in_doubt",
        "last_acked",
        "last_received_from",
        "last_sent",
        "moving",
        "next_unique_id",
        "received_messages",
        "sent_through",
        "settled",
        "store_is_behind",
    ];
    let name = key.strip_suffix(&format!("-{cid}"));
    name.is_some_and(|name| state.contains(&name))
        // Queued here by themselves (unsent_superseded.rs, inbox_kept.rs).
        || key.starts_with(&row_prefix(QueueKind::Outbound, cid))
        || key.starts_with(AGENT_KEY_PREFIX)
        || key.starts_with(RECEIVED_KEY_PREFIX)
        || REMEMBERED.iter().any(|known| key.starts_with(known))
}

/// What of `theirs` is added to `here`, the values of the account `cid`.
pub(super) fn merged(cid: u64, theirs: &Rows, here: &Rows) -> Merged {
    let mut merged = Merged::default();
    let kept_by_content = [
        format!("scratchpad:{cid}:file:"),
        format!("cdoc-picture:{cid}:"),
    ];
    let documents = format!("cdoc-chat:{cid}:");
    let mut docs: BTreeSet<&str> = BTreeSet::new();
    let sorted: BTreeMap<&String, &Vec<u8>> = theirs.iter().collect();
    for (key, value) in sorted {
        if let Some((doc, _)) = key.strip_prefix(&documents).and_then(|k| k.split_once('#')) {
            // The index, `#index`, names no document: each opens without its entry there.
            if !doc.is_empty() {
                let _new = docs.insert(&key[..documents.len() + doc.len()]);
            }
            continue;
        }
        if here.get(key) == Some(value) || runs(cid, key) {
            continue;
        }
        let ours_to_add = key == AT_REST || kept_by_content.iter().any(|k| key.starts_with(k));
        match ours_to_add && !here.contains_key(key) {
            true => merged.add.push((key.clone(), value.clone())),
            false => merged.left.push(key.clone()),
        }
    }
    for doc in docs {
        document(doc, theirs, here, &mut merged);
    }
    merged
}

fn document(doc: &str, theirs: &Rows, here: &Rows, merged: &mut Merged) {
    let own = parts(here, &format!("{doc}#"));
    let mut versions = vec![parts(theirs, &format!("{doc}#"))];
    let beside = listed(theirs, doc);
    versions.extend(
        beside
            .iter()
            .map(|of| parts(theirs, &format!("{doc}#beside-{of}-"))),
    );
    versions.retain(|version| *version != (None, None));
    let mut own_digest = digest_of(own);
    if own == (None, None) && !versions.is_empty() {
        let first = versions.remove(0);
        put(&mut merged.add, &format!("{doc}#"), first);
        own_digest = digest_of(first);
    }
    let before: Vec<String> = listed(here, doc)
        .into_iter()
        .filter(|of| parts(here, &format!("{doc}#beside-{of}-")) != (None, None))
        .collect();
    let mut list = before.clone();
    for version in versions {
        let of = digest_of(version);
        if of == own_digest || list.contains(&of) {
            continue;
        }
        if list.len() >= MOST_BESIDE {
            merged.left.push(format!("{doc}#base"));
            continue;
        }
        put(&mut merged.add, &format!("{doc}#beside-{of}-"), version);
        list.push(of);
    }
    if list != before {
        let list = list.join("\n").into_bytes();
        merged.add.push((format!("{doc}#beside"), list));
    }
}

fn put(add: &mut Vec<(String, Vec<u8>)>, at: &str, (base, pending): Parts) {
    for (name, part) in [("base", base), ("pending", pending)] {
        if let Some(part) = part {
            add.push((format!("{at}{name}"), part.clone()));
        }
    }
}

#[cfg(test)]
#[path = "page_records_tests.rs"]
mod tests;
