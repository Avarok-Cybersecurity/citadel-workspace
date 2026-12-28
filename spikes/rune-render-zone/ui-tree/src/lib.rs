//! SPIKE: the prototype UI-tree message a sandboxed app sends instead of `DrawCommand`s.
//!
//! The app builds a declarative tree; each frame is a list of ops (a whole root, or a keyed
//! replace / set-text diff). The host decodes strictly, applies the ops to a copy, validates the
//! whole result against [`limits`], and only then swaps it in: a refused frame changes nothing.
//! Text is always text (never markup); actions come back as [`UiAction`] events keyed by node.

#![no_std]
extern crate alloc;

pub mod codec;
pub mod limits;
pub mod node;
pub mod tree;

#[cfg(test)]
mod tests;

pub use codec::{decode, encode, DecodeError};
pub use limits::{validate, Refusal};
pub use node::{Kind, Node, Tone, UiAction, UiFrame, UiOp};
pub use tree::Tree;
