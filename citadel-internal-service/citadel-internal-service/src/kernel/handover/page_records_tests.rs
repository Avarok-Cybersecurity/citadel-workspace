use super::*;

const CID: u64 = 7;

fn rows(of: &[(&str, &str)]) -> Rows {
    of.iter()
        .map(|(key, value)| (key.to_string(), value.as_bytes().to_vec()))
        .collect()
}

fn with(here: &Rows, merged: &Merged) -> Rows {
    let mut after = here.clone();
    after.extend(merged.add.iter().cloned());
    after
}

#[test]
fn files_and_pictures_only_there_are_added_and_nothing_here_is_replaced() {
    let theirs = rows(&[
        ("scratchpad:7:file:aa", "manifest"),
        ("scratchpad:7:file:aa#0", "bytes"),
        ("cdoc-picture:7:doc:bb", "theirs"),
    ]);
    let here = rows(&[("cdoc-picture:7:doc:bb", "ours")]);
    let merged = merged(CID, &theirs, &here);
    let after = with(&here, &merged);
    assert_eq!(after["scratchpad:7:file:aa"], b"manifest");
    assert_eq!(after["scratchpad:7:file:aa#0"], b"bytes");
    assert_eq!(after["cdoc-picture:7:doc:bb"], b"ours");
    assert_eq!(merged.left, ["cdoc-picture:7:doc:bb"]);
}

#[test]
fn a_document_only_there_is_added_as_it_is() {
    let theirs = rows(&[
        ("cdoc-chat:7:d#base", "b"),
        ("cdoc-chat:7:d#pending", "p"),
        ("cdoc-chat:7:#index", "i"),
    ]);
    let merged = merged(CID, &theirs, &Rows::new());
    assert_eq!(
        merged.add,
        [
            ("cdoc-chat:7:d#base".to_string(), b"b".to_vec()),
            ("cdoc-chat:7:d#pending".to_string(), b"p".to_vec())
        ]
    );
    assert!(merged.left.is_empty());
}

#[test]
fn each_other_version_of_a_document_is_kept_beside_it_once() {
    let mut here = rows(&[("cdoc-chat:7:d#base", "ours")]);
    let versions = ["one", "two", "one"].map(|v| rows(&[("cdoc-chat:7:d#base", v)]));
    for theirs in &versions {
        let merged = merged(CID, theirs, &here);
        assert!(merged.left.is_empty());
        here = with(&here, &merged);
    }
    assert_eq!(here["cdoc-chat:7:d#base"], b"ours");
    let list = listed(&here, "cdoc-chat:7:d");
    let kept: Vec<&[u8]> = list
        .iter()
        .map(|of| here[&format!("cdoc-chat:7:d#beside-{of}-base")].as_slice())
        .collect();
    assert_eq!(kept, [b"one", b"two"]);
    assert!(merged(CID, &here.clone(), &here).add.is_empty(), "itself");
}

#[test]
fn a_version_the_page_brought_in_makes_room() {
    let mut here = rows(&[("cdoc-chat:7:d#base", "ours")]);
    for n in 0..MOST_BESIDE + 1 {
        let theirs = rows(&[("cdoc-chat:7:d#base", &format!("v{n}"))]);
        let merged = merged(CID, &theirs, &here);
        assert_eq!(merged.left.is_empty(), n < MOST_BESIDE, "{n}");
        here = with(&here, &merged);
    }
    here.retain(|key, _| !key.contains("#beside-"));
    let theirs = rows(&[("cdoc-chat:7:d#base", "later")]);
    let merged = merged(CID, &theirs, &here);
    assert!(merged.left.is_empty());
    assert_eq!(listed(&with(&here, &merged), "cdoc-chat:7:d").len(), 1);
}

#[test]
fn only_what_a_person_would_miss_is_left() {
    let theirs = rows(&[
        ("last_sent-7", "1"),
        ("outbound_messages-7-9-41", "row"),
        ("agent:window_inbox:index", "i"),
        ("chat-recent:7:#index", "r"),
        ("app:notes:x", "data"),
        ("p2p_paused_outbox_9_1", "held"),
        ("same", "same"),
    ]);
    let here = rows(&[("last_sent-7", "2"), ("same", "same")]);
    let merged = merged(CID, &theirs, &here);
    assert!(merged.add.is_empty());
    assert_eq!(merged.left, ["app:notes:x", "p2p_paused_outbox_9_1"]);
}
