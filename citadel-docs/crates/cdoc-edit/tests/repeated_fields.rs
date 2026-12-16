//! Two or more undos restoring one deleted field each put a copy back with the field's id.
//! Every replica keeps the copy with the lowest unit id and reads the others as hidden
//! (`cdoc_crdt::hidden_fields`), whatever order the updates arrive in.

mod common;

use cdoc_crdt::{hidden_fields, ClientId};
use cdoc_edit::{Command, Editor};
use cdoc_model::test_support::fixtures::kitchen_sink;
use cdoc_model::FieldId;
use common::fields::{fields, replace_field, shown};
use common::ops::converge;
use common::ops::Op::{Cmd, Select, Undo};
use common::ops::{apply_on_peer, deliver, Op};
use common::{at, caret, check, editor, peer};

#[test]
fn two_undos_restoring_one_field_show_it_once() {
    let doc = converge(&[
        (false, Cmd(5, 0, 0), true),
        (false, Cmd(5, 0, 0), false),
        (true, Select(58279, 0), false),
        (false, Cmd(32, 24749, 26464), false),
        (true, Cmd(0, 0, 0), false),
        (false, Undo, false),
        (true, Undo, false),
    ]);
    let ids: Vec<_> = doc
        .inlines()
        .filter_map(|i| match &i.content {
            cdoc_model::InlineContent::FormField(f) => Some(f.id.clone()),
            _ => None,
        })
        .collect();
    let mut unique = ids.clone();
    unique.dedup();
    assert_eq!(ids, unique, "every field id shown once");
}

/// A replica's updates: replacing the first field, then undoing that.
fn delete_and_restore(e: &mut Editor<'_>) -> Vec<Vec<u8>> {
    let replace = replace_field(e, 0);
    let deleted = e.apply(replace).expect("replaces the field").update;
    let restored = apply_on_peer(e, &Op::Undo, 1).expect("the undo restores it");
    vec![deleted, restored]
}

/// The kitchen sink, its first field's id, and the updates of three replicas (clients 2 to
/// 4) each deleting and restoring that field.
fn three_restorers() -> (Editor<'static>, FieldId, Vec<Vec<Vec<u8>>>) {
    let base = editor(&kitchen_sink(), 1);
    let id = fields(&base)[0].1.clone();
    let updates = (2..=4)
        .map(|client| delete_and_restore(&mut peer(&base, client)))
        .collect();
    (base, id, updates)
}

fn copies(e: &Editor<'_>, id: &FieldId) -> Vec<usize> {
    fields(e)
        .into_iter()
        .filter(|(_, f)| f == id)
        .map(|(unit, _)| unit)
        .collect()
}

#[test]
fn three_copies_resolve_alike_in_every_merge_order() {
    let (base, id, updates) = three_restorers();
    let orders = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
    ];
    let mut models = Vec::new();
    for order in orders {
        let mut d = peer(&base, 9);
        for i in order {
            deliver(&mut d, &mut updates[i].clone());
        }
        check(&d);
        let copies = copies(&d, &id);
        assert_eq!(copies.len(), 3, "{order:?}: each undo restored a copy");
        let hidden = hidden_fields(d.doc()).unwrap();
        for unit in copies {
            let unit_id = d.doc().id_at(unit).unwrap();
            let kept = unit_id.client == ClientId(2);
            assert_eq!(
                !hidden.contains(&unit_id),
                kept,
                "{order:?}: client 2's copy kept"
            );
        }
        assert_eq!(shown(&d).iter().filter(|f| **f == id).count(), 1);
        models.push(d.model().clone());
    }
    assert!(
        models.windows(2).all(|w| w[0] == w[1]),
        "every order shows one document"
    );
}

#[test]
fn deleting_the_kept_copy_shows_the_next_one_in_its_own_block() {
    let (base, id, updates) = three_restorers();
    let mut d = peer(&base, 9);
    for mut u in updates {
        deliver(&mut d, &mut u);
    }
    // Each copy in a paragraph of its own, so showing another copy changes a block the
    // deletion never touched.
    for unit in copies(&d, &id).into_iter().skip(1).rev() {
        caret(&mut d, unit);
        d.apply(Command::SplitParagraph).expect("splits");
    }
    check(&d);
    let kept = copies(&d, &id)
        .into_iter()
        .find(|&u| d.doc().id_at(u).unwrap().client == ClientId(2))
        .expect("client 2's copy");
    d.apply(Command::Replace {
        from: at(&d, kept),
        to: at(&d, kept + 1),
        text: "F".to_owned(),
    })
    .expect("replaces the kept copy");
    check(&d);
    assert_eq!(shown(&d).iter().filter(|f| **f == id).count(), 1);
}
