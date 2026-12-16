//! Concurrent inserts at one place (format 3): the insert that continues its own author's text
//! goes first, so one person's characters never land inside the other's word, whichever client
//! id is lower. Two real replicas, updates delivered in random interleavings; no stand-in for
//! the CRDT.

mod common;

use cdoc_crdt::{ClientId, Doc, Id};
use common::ROOM;
use proptest::prelude::*;

/// A replica typing one character at a time just after `after` (then after what it typed).
struct Typist {
    doc: Doc,
    after: Id,
    typed: String,
    outbox: Vec<Vec<u8>>,
    /// Updates from the other replica not yet applied, in the order they were sent.
    inbox: Vec<Vec<u8>>,
}

impl Typist {
    fn type_char(&mut self, c: char) {
        let before = self.doc.state_vector();
        let at = self.doc.locate(self.after).expect("held").index + 1;
        self.doc.insert_text(at, &c.to_string()).expect("types");
        self.after = self.doc.id_at(at).expect("just typed");
        self.typed.push(c);
        self.outbox.push(self.doc.encode_diff(&before));
    }

    fn receive_one(&mut self) {
        if !self.inbox.is_empty() {
            let u = self.inbox.remove(0);
            self.doc.apply_update(&u, ROOM).expect("applies");
        }
    }
}

#[derive(Debug, Clone, Copy)]
enum Step {
    A,
    B,
    ToA,
    ToB,
}

/// A writes `word`, B receives it; then both type at its end concurrently: B's first character
/// before any of A's new ones reach it (later ones in any interleaving).
fn run(
    a_client: u64,
    b_client: u64,
    word: &str,
    a_new: &str,
    b_new: &str,
    steps: &[Step],
) -> (Doc, Doc, String, String) {
    let mut a = Doc::new(ClientId(a_client));
    let mut b = Doc::new(ClientId(b_client));
    let sv = a.state_vector();
    a.insert_text(0, word).expect("types");
    b.apply_update(&a.encode_diff(&sv), ROOM).expect("applies");
    let end = a
        .id_at(word.chars().count() - 1)
        .expect("the word's last unit");
    let typist = |doc| Typist {
        doc,
        after: end,
        typed: String::new(),
        outbox: Vec::new(),
        inbox: Vec::new(),
    };
    let (mut a, mut b) = (typist(a), typist(b));
    let (mut a_left, mut b_left) = (a_new.chars(), b_new.chars());
    b.type_char(b_left.next().expect("B types at least one"));
    for step in steps {
        match step {
            Step::A => {
                if let Some(c) = a_left.next() {
                    a.type_char(c);
                }
            }
            Step::B => {
                if let Some(c) = b_left.next() {
                    b.type_char(c);
                }
            }
            Step::ToA => a.receive_one(),
            Step::ToB => b.receive_one(),
        }
        b.inbox.append(&mut a.outbox);
        a.inbox.append(&mut b.outbox);
    }
    for c in a_left {
        a.type_char(c);
    }
    for c in b_left {
        b.type_char(c);
    }
    b.inbox.append(&mut a.outbox);
    a.inbox.append(&mut b.outbox);
    while !a.inbox.is_empty() || !b.inbox.is_empty() {
        a.receive_one();
        b.receive_one();
    }
    (a.doc, b.doc, a.typed, b.typed)
}

fn steps() -> impl Strategy<Value = Vec<Step>> {
    prop::collection::vec(
        prop_oneof![
            Just(Step::A),
            Just(Step::B),
            Just(Step::ToA),
            Just(Step::ToB)
        ],
        0..24,
    )
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(512))]

    /// Whatever the client ids and the interleaving: the replicas converge, A's word goes on
    /// with A's characters, and B's follow it whole.
    #[test]
    fn each_continues_its_own_text(
        (a_client, b_client) in (1u64..6, 1u64..6).prop_filter("distinct", |(a, b)| a != b),
        word in "[a-e]{1,5}",
        a_new in "[A-E]{1,6}",
        b_new in "[v-z]{1,6}",
        steps in steps(),
    ) {
        let (a, b, a_typed, b_typed) = run(a_client, b_client, &word, &a_new, &b_new, &steps);
        prop_assert_eq!(a.visible_text(), b.visible_text());
        prop_assert_eq!(a.visible_text(), format!("{word}{a_typed}{b_typed}"));
    }
}

/// Format 2 bytes, written by the build before this rule (citadel-docs 42e934c): A (client 2)
/// typed "hello"; then A typed "X" and B (client 1) "Z" at its end concurrently. Format 2
/// ordered them by client id, so both replicas held "helloZX".
fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(format!(
        "{}/tests/fixtures/format2/{name}",
        env!("CARGO_MANIFEST_DIR")
    ))
    .expect("fixture")
}

#[test]
fn a_format_2_snapshot_keeps_its_order() {
    let doc =
        Doc::decode_snapshot(&fixture("merged.snapshot"), ClientId(9)).expect("reads format 2");
    assert_eq!(doc.visible_text(), "helloZX");
}

#[test]
fn format_2_updates_keep_their_order_in_every_arrival_order() {
    for order in [
        ["hello.update", "x.update", "z.update"],
        ["hello.update", "z.update", "x.update"],
        ["z.update", "x.update", "hello.update"],
    ] {
        let mut doc = Doc::new(ClientId(9));
        for name in order {
            doc.apply_update(&fixture(name), ROOM)
                .expect("reads format 2");
        }
        assert_eq!(doc.visible_text(), "helloZX", "{order:?}");
    }
}

/// A replica upgraded from a format 2 snapshot and one rebuilt from format 2 updates hold one
/// document, and stay one under new concurrent edits at the old ones' place.
#[test]
fn upgraded_replicas_converge_with_each_other() {
    let mut from_snapshot =
        Doc::decode_snapshot(&fixture("merged.snapshot"), ClientId(7)).expect("reads");
    let mut from_updates = Doc::new(ClientId(8));
    for name in ["z.update", "hello.update", "x.update"] {
        from_updates
            .apply_update(&fixture(name), ROOM)
            .expect("reads");
    }
    let (s1, s2) = (from_snapshot.state_vector(), from_updates.state_vector());
    from_snapshot.insert_text(5, "P").expect("types");
    from_updates.insert_text(5, "Q").expect("types");
    let (u1, u2) = (
        from_snapshot.encode_diff(&s1),
        from_updates.encode_diff(&s2),
    );
    from_snapshot.apply_update(&u2, ROOM).expect("applies");
    from_updates.apply_update(&u1, ROOM).expect("applies");
    // And through a format 3 snapshot of the upgraded document.
    let mut third = Doc::decode_snapshot(&from_snapshot.encode_snapshot(), ClientId(10))
        .expect("reads format 3");
    let s3 = third.state_vector();
    third.insert_text(6, "R").expect("types");
    let u3 = third.encode_diff(&s3);
    from_snapshot.apply_update(&u3, ROOM).expect("applies");
    from_updates.apply_update(&u3, ROOM).expect("applies");
    assert_eq!(from_snapshot.visible_text(), from_updates.visible_text());
    assert_eq!(from_snapshot.visible_text(), third.visible_text());
    assert!(
        from_snapshot.visible_text().contains("ZX"),
        "the format 2 order stands: {}",
        from_snapshot.visible_text()
    );
}
