//! The host's copy of an app's tree: frames apply atomically or not at all.

use crate::codec::decode;
use crate::limits::{validate, Refusal, MAX_FRAME_BYTES, MAX_OPS};
use crate::node::{Kind, Node, UiFrame, UiOp};

#[derive(Default)]
pub struct Tree {
    root: Option<Node>,
    seq: Option<u32>,
}

impl Tree {
    pub fn root(&self) -> Option<&Node> {
        self.root.as_ref()
    }

    pub fn seq(&self) -> Option<u32> {
        self.seq
    }

    /// Size cap, strict decode, then [`Tree::apply`].
    pub fn apply_bytes(&mut self, bytes: &[u8]) -> Result<u32, Refusal> {
        if bytes.len() > MAX_FRAME_BYTES {
            return Err(Refusal::FrameTooLarge { bytes: bytes.len() });
        }
        let frame: UiFrame = decode(bytes).map_err(|e| Refusal::Decode(e.0))?;
        self.apply(frame)
    }

    /// Applies every op to a copy, validates the result, and only then replaces the tree.
    pub fn apply(&mut self, frame: UiFrame) -> Result<u32, Refusal> {
        if let Some(last) = self.seq {
            if frame.seq <= last {
                return Err(Refusal::StaleSeq {
                    seq: frame.seq,
                    last,
                });
            }
        }
        if frame.ops.len() > MAX_OPS {
            return Err(Refusal::TooManyOps {
                ops: frame.ops.len(),
            });
        }
        let mut next = self.root.clone();
        for op in frame.ops {
            apply_op(&mut next, op)?;
        }
        let root = next.ok_or(Refusal::NoRoot)?;
        validate(&root)?;
        self.root = Some(root);
        self.seq = Some(frame.seq);
        Ok(frame.seq)
    }
}

fn apply_op(root: &mut Option<Node>, op: UiOp) -> Result<(), Refusal> {
    match op {
        UiOp::Root { node } => {
            *root = Some(node);
            Ok(())
        }
        UiOp::Replace { key, node } => {
            let target = find(root.as_mut().ok_or(Refusal::NoRoot)?, &key)
                .ok_or(Refusal::UnknownKey { key })?;
            *target = node;
            Ok(())
        }
        UiOp::SetText { key, text } => {
            let target = find(root.as_mut().ok_or(Refusal::NoRoot)?, &key)
                .ok_or_else(|| Refusal::UnknownKey { key: key.clone() })?;
            match &mut target.kind {
                Kind::Heading { text: t, .. } | Kind::Text { text: t, .. } => {
                    *t = text;
                    Ok(())
                }
                _ => Err(Refusal::NotText { key }),
            }
        }
    }
}

/// Iterative, so a hostile deep tree cannot overflow the host's stack before validation.
fn find<'a>(root: &'a mut Node, key: &str) -> Option<&'a mut Node> {
    let mut stack: alloc::vec::Vec<&'a mut Node> = alloc::vec![root];
    while let Some(n) = stack.pop() {
        if n.key == key {
            return Some(n);
        }
        stack.extend(n.children.iter_mut());
    }
    None
}
