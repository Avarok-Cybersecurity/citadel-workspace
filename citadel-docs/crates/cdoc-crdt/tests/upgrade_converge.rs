//! A document written under format 2, upgraded by replicas that came to it different ways (its
//! snapshot, its updates in different orders), then edited concurrently under format 3:
//! inserts at the format 2 inserts' place, deletions, any delivery order. Every replica ends
//! identical.

mod common;

use cdoc_crdt::{ClientId, Doc};
use common::ROOM;
use proptest::prelude::*;

/// Format 2 bytes from the build before format 3 (`continuation_first.rs` says what they hold).
fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(format!(
        "{}/tests/fixtures/format2/{name}",
        env!("CARGO_MANIFEST_DIR")
    ))
    .expect("fixture")
}

/// Three replicas of the format 2 document: from its snapshot, and from its updates in two
/// arrival orders.
fn upgraded() -> Vec<Doc> {
    let mut from_snapshot =
        Doc::decode_snapshot(&fixture("merged.snapshot"), ClientId(3)).expect("reads");
    let mut docs = vec![Doc::new(ClientId(4)), Doc::new(ClientId(5))];
    for (doc, order) in docs.iter_mut().zip([
        ["hello.update", "x.update", "z.update"],
        ["z.update", "x.update", "hello.update"],
    ]) {
        for name in order {
            doc.apply_update(&fixture(name), ROOM).expect("reads");
        }
    }
    // A format 3 snapshot of the upgraded document reads back alike.
    from_snapshot =
        Doc::decode_snapshot(&from_snapshot.encode_snapshot(), ClientId(3)).expect("reads");
    docs.insert(0, from_snapshot);
    docs
}

#[derive(Debug, Clone)]
enum Step {
    Insert {
        replica: usize,
        at: u8,
        text: String,
    },
    Delete {
        replica: usize,
        at: u8,
    },
    Deliver {
        message: u16,
        to: usize,
    },
}

fn step() -> BoxedStrategy<Step> {
    prop_oneof![
        4 => (0usize..3, 0u8..9, "[p-t]{1,3}").prop_map(|(replica, at, text)| Step::Insert { replica, at, text }),
        1 => (0usize..3, 0u8..9).prop_map(|(replica, at)| Step::Delete { replica, at }),
        3 => (any::<u16>(), 0usize..3).prop_map(|(message, to)| Step::Deliver { message, to }),
    ]
    .boxed()
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]

    #[test]
    fn upgraded_replicas_converge(steps in prop::collection::vec(step(), 1..40)) {
        let mut docs = upgraded();
        prop_assert!(docs.iter().all(|d| d.visible_text() == "helloZX"));
        let mut messages: Vec<Vec<u8>> = Vec::new();
        for s in &steps {
            match s {
                Step::Insert { replica, at, text } => {
                    let d = &mut docs[*replica];
                    let before = d.state_vector();
                    // Mostly at the format 2 inserts' place (index 5, after "hello").
                    d.insert_text(usize::from(*at).min(d.len()), text).expect("types");
                    messages.push(d.encode_diff(&before));
                }
                Step::Delete { replica, at } => {
                    let d = &mut docs[*replica];
                    if d.is_empty() {
                        continue;
                    }
                    let before = d.state_vector();
                    d.delete(usize::from(*at).min(d.len() - 1), 1).expect("deletes");
                    messages.push(d.encode_diff(&before));
                }
                Step::Deliver { message, to } if !messages.is_empty() => {
                    let m = &messages[usize::from(*message) % messages.len()];
                    docs[*to].apply_update(m, ROOM).expect("applies");
                }
                Step::Deliver { .. } => {}
            }
        }
        for d in &mut docs {
            for m in messages.iter().rev() {
                d.apply_update(m, ROOM).expect("applies");
            }
        }
        let text = docs[0].visible_text();
        prop_assert!(docs.iter().all(|d| d.visible_text() == text && !d.has_pending()), "{:?}", docs.iter().map(Doc::visible_text).collect::<Vec<_>>());
    }
}
