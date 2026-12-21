//! Maps a validated UI tree onto Rune elements. Strings go to `text()` / `label()` only: Rune
//! draws them as text and mirrors them as DOM text nodes, never as markup.

use rune::tok::{self, type_};
use rune::{col, el, row, text, text_input, Cx, El, TextEdit};
use std::collections::BTreeMap;
use std::rc::Rc;
use std::sync::Arc;
use ui_tree::{Kind, Node, Tone, UiAction};

/// Where actions go: the page's worker bridge on the web, a log natively.
pub type Sink = Rc<dyn Fn(&UiAction)>;

pub struct State {
    pub root: Option<Arc<Node>>,
    pub seq: u32,
    /// The host owns every field's edit state, so a new frame can never clobber IME composition.
    pub fields: BTreeMap<String, TextEdit>,
    pub sink: Sink,
}

impl State {
    pub fn new(sink: Sink) -> Self {
        Self {
            root: None,
            seq: 0,
            fields: BTreeMap::new(),
            sink,
        }
    }

    fn emit(&self, key: &str, action: &str, value: Option<String>) {
        if action.is_empty() {
            return;
        }
        (self.sink)(&UiAction {
            seq: self.seq,
            key: key.into(),
            action: action.into(),
            value,
        });
    }
}

pub fn view(s: &State, cx: &mut Cx<State>) -> El {
    let dark = cx.system_dark();
    let t = tok::theme(dark);
    let body = match &s.root {
        Some(root) => build(root, s, dark),
        None => text("Loading…").color(t.text_secondary),
    };
    col()
        .key("zone")
        .w_full()
        .h_full()
        .padding(16.0)
        .fill(t.bg)
        .child(body)
}

fn children(n: &Node, s: &State, dark: bool, mut parent: El) -> El {
    for c in &n.children {
        parent = parent.child(build(c, s, dark));
    }
    parent
}

fn build(n: &Node, s: &State, dark: bool) -> El {
    let t = tok::theme(dark);
    let key = n.key.clone();
    match &n.kind {
        Kind::Column { gap } => children(n, s, dark, col().key(key).w_full().gap(f32::from(*gap))),
        Kind::Row { gap } => children(
            n,
            s,
            dark,
            row().key(key).w_full().center_y().gap(f32::from(*gap)),
        ),
        Kind::Grid {
            columns,
            gap,
            label,
        } => {
            let g = col()
                .key(key)
                .role("group")
                .label(label.clone())
                .w_full()
                .equal_columns(usize::from(*columns))
                .gap(f32::from(*gap));
            children(n, s, dark, g)
        }
        Kind::List { label } => {
            let list = col().key(key).role("list").label(label.clone()).gap(4.0);
            // A role on a `text()` replaces its mirrored text, so each item wraps its child. `/` is
            // outside the guest key charset: the host's keys can never collide with an app's.
            n.children.iter().fold(list, |l, c| {
                l.child(
                    el().key(format!("{}/li", c.key))
                        .role("listitem")
                        .child(build(c, s, dark)),
                )
            })
        }
        Kind::Heading { text: s_, level } => {
            let font = if *level <= 2 {
                type_::TITLE
            } else {
                type_::SECTION
            };
            text(s_.clone())
                .key(key)
                .role("heading")
                .level(u32::from(*level))
                .font(font)
                .color(t.text)
                .grow(1.0)
        }
        Kind::Text { text: s_, tone } => {
            let c = if *tone == Tone::Muted {
                t.text_secondary
            } else {
                t.text
            };
            text(s_.clone())
                .key(key)
                .font(type_::BODY)
                .color(c)
                .center()
        }
        Kind::Button {
            label,
            action,
            selected,
            emphasis,
        } => {
            let fill = if *selected || *emphasis {
                tok::accent(0, dark)
            } else {
                t.card
            };
            let (k, a) = (n.key.clone(), action.clone());
            el().key(key)
                .role("button")
                .label(label.clone())
                .focusable(true)
                .checked(*selected)
                .h(40.0)
                .min_w(40.0)
                .px(8.0)
                .center()
                .radius(8.0)
                .fill(fill)
                .on_press(move |s: &mut State| s.emit(&k, &a, None))
                .child(text(label.clone()).font(type_::LABEL).color(t.text))
        }
        Kind::TextField {
            label,
            placeholder,
            submit_action,
        } => {
            let empty = TextEdit::new("");
            let edit = s.fields.get(&n.key).unwrap_or(&empty);
            let (lens_key, k, a) = (n.key.clone(), n.key.clone(), submit_action.clone());
            text_input(edit, type_::BODY)
                .key(key)
                .label(label.clone())
                .placeholder(placeholder.clone(), t.text_secondary)
                .color(t.text)
                .w_full()
                .h(44.0)
                .padding(10.0)
                .radius(8.0)
                .fill(t.card)
                .on_edit(move |s: &mut State| s.fields.entry(lens_key.clone()).or_default())
                .on_submit(move |s: &mut State, _tx: &mut rune::Tx| {
                    let value = s.fields.get_mut(&k).map(|f| {
                        let v = f.text.clone();
                        f.clear();
                        v
                    });
                    s.emit(&k, &a, value);
                })
        }
    }
}
