//! The wire types. Coordinates never appear: the host lays the tree out.

use alloc::string::String;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

/// One element. `key` is unique in the tree and names the element in diffs and actions.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Node {
    pub key: String,
    pub kind: Kind,
    /// Only containers (`Column`, `Row`, `Grid`, `List`) may have children.
    pub children: Vec<Node>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Column {
        gap: u8,
    },
    Row {
        gap: u8,
    },
    /// `columns` equal columns, children in reading order.
    Grid {
        columns: u8,
        gap: u8,
        label: String,
    },
    List {
        label: String,
    },
    Heading {
        text: String,
        level: u8,
    },
    Text {
        text: String,
        tone: Tone,
    },
    /// Pressing it sends `UiAction { key, action, value: None }`.
    Button {
        label: String,
        action: String,
        selected: bool,
        emphasis: bool,
    },
    /// The host owns the edit state (IME composition included); Enter sends
    /// `UiAction { key, action: submit_action, value: Some(text) }` and clears the field.
    TextField {
        label: String,
        placeholder: String,
        submit_action: String,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Tone {
    Normal,
    Muted,
}

/// One frame: ops applied in order, atomically, after `seq` strictly increases.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct UiFrame {
    pub seq: u32,
    pub ops: Vec<UiOp>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UiOp {
    /// Replace the whole tree.
    Root { node: Node },
    /// Replace the subtree keyed `key`.
    Replace { key: String, node: Node },
    /// Set the text of the `Heading` or `Text` keyed `key`.
    SetText { key: String, text: String },
}

/// What the host sends back when the person acts on an element.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct UiAction {
    /// The frame the person saw when acting.
    pub seq: u32,
    pub key: String,
    pub action: String,
    pub value: Option<String>,
}
