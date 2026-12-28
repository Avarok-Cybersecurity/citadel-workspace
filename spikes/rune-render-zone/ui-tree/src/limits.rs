//! What the host enforces on a whole tree after every frame. A tree breaking any rule is refused
//! whole; the previous tree stays on screen.

use crate::node::{Kind, Node};
use alloc::collections::BTreeSet;
use alloc::string::String;

/// A frame's encoded bytes are checked before decoding.
pub const MAX_FRAME_BYTES: usize = 256 * 1024;
pub const MAX_OPS: usize = 256;
pub const MAX_NODES: usize = 2048;
/// The root is depth 1.
pub const MAX_DEPTH: usize = 16;
pub const MAX_KEY_BYTES: usize = 64;
pub const MAX_ACTION_BYTES: usize = 64;
/// One string (text, label, placeholder), in Unicode scalar values.
pub const MAX_TEXT_CHARS: usize = 1024;
/// Every string in the tree together, in bytes.
pub const MAX_TOTAL_TEXT_BYTES: usize = 64 * 1024;
pub const MAX_GRID_COLUMNS: u8 = 12;
pub const MAX_GAP: u8 = 64;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Refusal {
    FrameTooLarge { bytes: usize },
    Decode(String),
    StaleSeq { seq: u32, last: u32 },
    TooManyOps { ops: usize },
    NoRoot,
    UnknownKey { key: String },
    NotText { key: String },
    TooManyNodes,
    TooDeep,
    DuplicateKey { key: String },
    BadKey { key: String },
    BadAction { key: String },
    BadText { key: String },
    TooMuchText,
    LeafWithChildren { key: String },
    BadGrid { key: String },
    BadHeading { key: String },
    BadGap { key: String },
}

/// `[A-Za-z0-9_:.-]`, 1 to 64 bytes: safe in a DOM id and a log line.
pub fn is_key(s: &str) -> bool {
    (1..=MAX_KEY_BYTES).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b':' | b'.' | b'-'))
}

fn is_action(s: &str) -> bool {
    s.len() <= MAX_ACTION_BYTES && (s.is_empty() || is_key(s))
}

/// Plain text: no C0/C1 controls (newline included) and no bidi overrides or isolates, which
/// could make a label read differently from what the app's other strings say.
pub fn is_text(s: &str) -> bool {
    s.chars().count() <= MAX_TEXT_CHARS
        && !s.chars().any(|c| {
            c.is_control() || matches!(c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
        })
}

struct Walk {
    nodes: usize,
    text_bytes: usize,
    keys: BTreeSet<String>,
}

/// Every rule above, over the whole tree.
pub fn validate(root: &Node) -> Result<(), Refusal> {
    let mut w = Walk {
        nodes: 0,
        text_bytes: 0,
        keys: BTreeSet::new(),
    };
    walk(root, 1, &mut w)
}

fn walk(n: &Node, depth: usize, w: &mut Walk) -> Result<(), Refusal> {
    if depth > MAX_DEPTH {
        return Err(Refusal::TooDeep);
    }
    w.nodes += 1;
    if w.nodes > MAX_NODES {
        return Err(Refusal::TooManyNodes);
    }
    let key = || n.key.clone();
    if !is_key(&n.key) {
        return Err(Refusal::BadKey { key: key() });
    }
    if !w.keys.insert(n.key.clone()) {
        return Err(Refusal::DuplicateKey { key: key() });
    }
    check_kind(n, w)?;
    if !n.kind.is_container() && !n.children.is_empty() {
        return Err(Refusal::LeafWithChildren { key: key() });
    }
    n.children.iter().try_for_each(|c| walk(c, depth + 1, w))
}

fn check_kind(n: &Node, w: &mut Walk) -> Result<(), Refusal> {
    let key = || n.key.clone();
    let (texts, action): (&[&str], Option<&str>) = match &n.kind {
        Kind::Column { gap } | Kind::Row { gap } => {
            return (*gap <= MAX_GAP)
                .then_some(())
                .ok_or(Refusal::BadGap { key: key() })
        }
        Kind::Grid {
            columns,
            gap,
            label,
        } => {
            if !(1..=MAX_GRID_COLUMNS).contains(columns) || *gap > MAX_GAP {
                return Err(Refusal::BadGrid { key: key() });
            }
            (&[label.as_str()], None)
        }
        Kind::List { label } => (&[label.as_str()], None),
        Kind::Heading { text, level } => {
            if !(1..=3).contains(level) {
                return Err(Refusal::BadHeading { key: key() });
            }
            (&[text.as_str()], None)
        }
        Kind::Text { text, .. } => (&[text.as_str()], None),
        Kind::Button { label, action, .. } => (&[label.as_str()], Some(action.as_str())),
        Kind::TextField {
            label,
            placeholder,
            submit_action,
        } => (
            &[label.as_str(), placeholder.as_str()],
            Some(submit_action.as_str()),
        ),
    };
    texts_ok(n, texts, w)?;
    match action {
        Some(a) if !is_action(a) => Err(Refusal::BadAction { key: key() }),
        _ => Ok(()),
    }
}

fn texts_ok(n: &Node, texts: &[&str], w: &mut Walk) -> Result<(), Refusal> {
    for t in texts {
        if !is_text(t) {
            return Err(Refusal::BadText { key: n.key.clone() });
        }
        w.text_bytes += t.len();
    }
    (w.text_bytes <= MAX_TOTAL_TEXT_BYTES)
        .then_some(())
        .ok_or(Refusal::TooMuchText)
}

impl Kind {
    pub fn is_container(&self) -> bool {
        matches!(
            self,
            Kind::Column { .. } | Kind::Row { .. } | Kind::Grid { .. } | Kind::List { .. }
        )
    }
}
