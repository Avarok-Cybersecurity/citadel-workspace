use crate::limits::{MAX_DEPTH, MAX_FRAME_BYTES, MAX_NODES};
use crate::{encode, Kind, Node, Refusal, Tone, Tree, UiFrame, UiOp};
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use alloc::{format, vec};

fn text(key: &str, t: &str) -> Node {
    Node {
        key: key.into(),
        kind: Kind::Text {
            text: t.into(),
            tone: Tone::Normal,
        },
        children: vec![],
    }
}

fn col(key: &str, children: Vec<Node>) -> Node {
    Node {
        key: key.into(),
        kind: Kind::Column { gap: 4 },
        children,
    }
}

fn root(seq: u32, node: Node) -> UiFrame {
    UiFrame {
        seq,
        ops: vec![UiOp::Root { node }],
    }
}

#[test]
fn root_then_set_text_diff_applies() {
    let mut t = Tree::default();
    t.apply(root(1, col("r", vec![text("a", "one")]))).unwrap();
    t.apply(UiFrame {
        seq: 2,
        ops: vec![UiOp::SetText {
            key: "a".into(),
            text: "two".into(),
        }],
    })
    .unwrap();
    assert_eq!(t.root().unwrap().children[0], text("a", "two"));
}

#[test]
fn refused_frame_leaves_previous_tree() {
    let mut t = Tree::default();
    t.apply(root(1, col("r", vec![text("a", "one")]))).unwrap();
    let bad = UiFrame {
        seq: 2,
        ops: vec![
            UiOp::SetText {
                key: "a".into(),
                text: "changed".into(),
            },
            UiOp::Replace {
                key: "r".into(),
                node: col("r", vec![text("x", "1"), text("x", "2")]),
            },
        ],
    };
    assert_eq!(t.apply(bad), Err(Refusal::DuplicateKey { key: "x".into() }));
    assert_eq!(t.root().unwrap().children[0], text("a", "one"));
    assert_eq!(t.seq(), Some(1));
}

#[test]
fn stale_seq_refused() {
    let mut t = Tree::default();
    t.apply(root(5, text("a", "x"))).unwrap();
    assert_eq!(
        t.apply(root(5, text("a", "y"))),
        Err(Refusal::StaleSeq { seq: 5, last: 5 })
    );
}

#[test]
fn depth_and_node_limits() {
    let mut deep = text("leaf", "x");
    for i in 0..MAX_DEPTH {
        deep = col(&format!("d{i}"), vec![deep]);
    }
    assert_eq!(Tree::default().apply(root(1, deep)), Err(Refusal::TooDeep));
    let wide: Vec<Node> = (0..MAX_NODES)
        .map(|i| text(&format!("n{i}"), "x"))
        .collect();
    assert_eq!(
        Tree::default().apply(root(1, col("r", wide))),
        Err(Refusal::TooManyNodes)
    );
}

#[test]
fn text_is_text_but_controls_and_bidi_overrides_are_refused() {
    let markup = "<b>not bold</b> **nor this** <script>x</script>";
    assert!(Tree::default().apply(root(1, text("a", markup))).is_ok());
    for bad in ["a\nb", "\u{202E}evil", "\u{2066}x", "\u{0007}"] {
        assert_eq!(
            Tree::default().apply(root(1, text("a", bad))),
            Err(Refusal::BadText { key: "a".into() })
        );
    }
}

#[test]
fn keys_actions_leaves_and_grids_are_checked() {
    let k = |key: &str| Tree::default().apply(root(1, text(key, "x")));
    assert!(matches!(k(""), Err(Refusal::BadKey { .. })));
    assert!(matches!(k("has space"), Err(Refusal::BadKey { .. })));
    assert!(matches!(k(&"k".repeat(65)), Err(Refusal::BadKey { .. })));
    let button = |action: &str| Node {
        key: "b".into(),
        kind: Kind::Button {
            label: "B".into(),
            action: action.into(),
            selected: false,
            emphasis: false,
        },
        children: vec![],
    };
    assert!(Tree::default().apply(root(1, button("go:1"))).is_ok());
    assert!(matches!(
        Tree::default().apply(root(1, button("go 1"))),
        Err(Refusal::BadAction { .. })
    ));
    let mut leaf = text("a", "x");
    leaf.children.push(text("b", "y"));
    assert!(matches!(
        Tree::default().apply(root(1, leaf)),
        Err(Refusal::LeafWithChildren { .. })
    ));
    let grid = Node {
        key: "g".into(),
        kind: Kind::Grid {
            columns: 13,
            gap: 0,
            label: String::new(),
        },
        children: vec![],
    };
    assert!(matches!(
        Tree::default().apply(root(1, grid)),
        Err(Refusal::BadGrid { .. })
    ));
}

#[test]
fn bytes_capped_and_decoded_strictly() {
    let mut t = Tree::default();
    let big = vec![0u8; MAX_FRAME_BYTES + 1];
    assert_eq!(
        t.apply_bytes(&big),
        Err(Refusal::FrameTooLarge {
            bytes: MAX_FRAME_BYTES + 1
        })
    );
    let mut ok = encode(&root(1, text("a", "x"))).unwrap();
    ok.push(0);
    assert!(matches!(t.apply_bytes(&ok), Err(Refusal::Decode(e)) if e.contains("trailing")));
    assert!(matches!(
        t.apply_bytes(b"\xff\x00"),
        Err(Refusal::Decode(_))
    ));
    ok.pop();
    assert_eq!(t.apply_bytes(&ok), Ok(1));
}

#[test]
fn unknown_key_and_non_text_set_text_refused() {
    let mut t = Tree::default();
    t.apply(root(1, col("r", vec![text("a", "x")]))).unwrap();
    let set = |seq, key: &str| UiFrame {
        seq,
        ops: vec![UiOp::SetText {
            key: key.into(),
            text: "y".to_string(),
        }],
    };
    assert_eq!(
        t.apply(set(2, "zz")),
        Err(Refusal::UnknownKey { key: "zz".into() })
    );
    assert_eq!(
        t.apply(set(3, "r")),
        Err(Refusal::NotText { key: "r".into() })
    );
}
