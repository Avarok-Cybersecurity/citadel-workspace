//! A pattern over grants, as someone editing a workspace's app rules writes one. A finite
//! automaton: no backreferences and no look-around, so matching takes time linear in the grant
//! whatever the pattern, and the compiled size is bounded. The page's preview runs this same code
//! (`citadel-workspace-codec`), never the browser's own regular expressions.

use crate::app_grant::AppGrant;
use regex::bytes::{Regex, RegexBuilder};

pub const MAX_PATTERN_BYTES: usize = 128;
/// The most bytes a compiled pattern may take, which also bounds the time compiling one takes.
const MAX_COMPILED_BYTES: usize = 1 << 18;
const MAX_NESTING: u32 = 16;

/// Why a text is not a pattern. No detail of the engine's: the page says it in its own words.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PatternFault {
    /// Empty, longer than `MAX_PATTERN_BYTES`, or not printable ASCII.
    Form,
    /// Not a pattern the matcher reads, or one that compiles to too much.
    Syntax,
}

/// A compiled pattern. It matches whole grants only.
#[derive(Debug, Clone)]
pub struct GrantPattern(Regex);

fn build(text: &str) -> Result<Regex, PatternFault> {
    RegexBuilder::new(text)
        .unicode(false)
        .size_limit(MAX_COMPILED_BYTES)
        .nest_limit(MAX_NESTING)
        .build()
        .map_err(|_| PatternFault::Syntax)
}

impl GrantPattern {
    pub fn compile(text: &str) -> Result<Self, PatternFault> {
        let printable = text.bytes().all(|b| b.is_ascii_graphic());
        if text.is_empty() || text.len() > MAX_PATTERN_BYTES || !printable {
            return Err(PatternFault::Form);
        }
        // On its own first: `a)|(?:b` only reads inside the anchors, and would escape them.
        build(text)?;
        build(&format!("^(?:{text})$")).map(Self)
    }

    pub fn matches(&self, grant: &AppGrant) -> bool {
        self.0.is_match(grant.as_str().as_bytes())
    }
}
