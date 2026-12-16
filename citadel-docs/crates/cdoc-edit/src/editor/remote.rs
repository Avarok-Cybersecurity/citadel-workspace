//! Remote collaboration: updates from peers (never entering the local history) and awareness.

use super::Editor;
use crate::awareness::Awareness;
use crate::error::EditError;
use crate::outline::Outline;
use crate::position::{Position, Selection};
use crate::sync::sync;
use crate::wire::{Outcome, Remote};
use cdoc_crdt::{Id, PendingLimits, Unit};
use cdoc_layout::Rect;

/// The unit just after a caret, `None` at the end of the document.
#[derive(Debug, Clone, Copy)]
struct Next(Option<Id>);

/// What a remote update did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteApplied {
    /// Pages to repaint.
    pub dirty_pages: Vec<usize>,
    /// Units the update's remainder waits for (ask the peer for a diff when non-empty).
    pub missing: Vec<Id>,
    /// Buffered operations dropped to stay within the limits (a later diff sends them again).
    pub dropped: u64,
    /// The local selection, still anchored to the same text.
    pub selection: Selection,
    /// Pages in the document now.
    pub page_count: usize,
}

/// A peer's caret and selection as rectangles.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PeerView {
    /// The peer.
    pub client: cdoc_crdt::ClientId,
    /// The caret, if this replica holds the text it is anchored to.
    pub caret: Option<(usize, Rect)>,
    /// The selection highlight.
    pub rects: Vec<(usize, Rect)>,
}

impl Editor<'_> {
    /// Applies a peer's update, buffering at most `limits` of operations that wait for a
    /// dependency.
    pub fn apply_remote(
        &mut self,
        update: &[u8],
        limits: PendingLimits,
    ) -> Result<RemoteApplied, EditError> {
        let first = self.first_selected()?;
        let next = self.after_caret()?;
        let applied = self.doc.apply_update(update, limits)?;
        let mut pages = Vec::new();
        if !applied.changes.is_empty() {
            let new = Outline::build(&self.doc.structure());
            let dirty = sync(
                &self.doc,
                &mut self.model,
                &self.outline,
                &new,
                &applied.changes.blocks,
                &applied.changes.attrs,
                &mut self.hidden,
            )?;
            self.outline = new;
            pages = self.relayout(&dirty)?;
            let pinned = self.pin_start(self.selection, first)?;
            let followed = self.follow_run(pinned, next)?;
            self.selection = self.normalise(followed)?;
            self.goal_x = None;
        }
        Ok(RemoteApplied {
            dirty_pages: pages,
            missing: applied.missing,
            dropped: applied.dropped,
            selection: self.selection,
            page_count: self.page_count(),
        })
    }

    /// The first selected unit, `None` for a caret.
    fn first_selected(&self) -> Result<Option<Id>, EditError> {
        let range = self.selection.range(&self.doc)?;
        Ok(if range.is_empty() {
            None
        } else {
            self.doc.id_at(range.start)
        })
    }

    /// `s` with its start back on `first`. A position names the unit before its gap, so a peer's
    /// insertion at a selection's start lands inside it (and the next keystroke would replace
    /// the peer's text): the start belongs to the first selected unit instead, as the end
    /// belongs to the last. A `first` the peer deleted leaves the start where it fell.
    fn pin_start(&self, s: Selection, first: Option<Id>) -> Result<Selection, EditError> {
        let Some(at) = first
            .and_then(|id| self.doc.locate(id))
            .filter(|at| at.visible)
        else {
            return Ok(s);
        };
        let (a, h) = (s.anchor.index(&self.doc)?, s.head.index(&self.doc)?);
        let Some(start) = Position::at(&self.doc, at.index).filter(|_| a.min(h) < at.index) else {
            return Ok(s);
        };
        Ok(if a <= h {
            Selection { anchor: start, ..s }
        } else {
            Selection { head: start, ..s }
        })
    }

    /// For a caret, what follows it; `None` for a range.
    fn after_caret(&self) -> Result<Option<Next>, EditError> {
        let range = self.selection.range(&self.doc)?;
        Ok(range.is_empty().then(|| Next(self.doc.id_at(range.start))))
    }

    /// `s` past the characters a peer just typed at the caret, when they continue that peer's
    /// run: the unit before the caret is the peer's own (not this replica's), and they are its
    /// characters, new in this update (before `next`, the unit that followed the caret). Left
    /// where it was, the caret would sit inside the peer's text, and this replica's typing
    /// would split it, ahead of the peer's caret: every line the peer then broke would carry
    /// the peer's text down, and this caret with it. A break or paragraph the peer types is not
    /// passed, so the caret never leaves its line for the peer's.
    fn follow_run(&self, s: Selection, next: Option<Next>) -> Result<Selection, EditError> {
        let Some(Next(next)) = next else {
            return Ok(s);
        };
        let at = s.head.index(&self.doc)?;
        let owner = at
            .checked_sub(1)
            .and_then(|i| self.doc.id_at(i))
            .map(|id| id.client);
        if owner.is_none() || owner == Some(self.doc.client()) {
            return Ok(s);
        }
        let mut gap = at;
        while let (Some(id), Some(Unit::Char(_))) = (self.doc.id_at(gap), self.doc.unit_at(gap)) {
            if Some(id) == next || Some(id.client) != owner {
                break;
            }
            gap += 1;
        }
        if gap == at {
            return Ok(s);
        }
        Ok(Selection::caret(
            Position::at(&self.doc, gap).ok_or(EditError::UnknownPosition)?,
        ))
    }

    /// A peer's `applied` as the wire carries it: [`Self::outcome`] with what it left waiting
    /// (the first unit lacked, and what the limits dropped).
    pub fn remote_outcome(&self, applied: RemoteApplied) -> Result<Outcome, EditError> {
        let outcome = self.outcome(Vec::new(), applied.dirty_pages, Vec::new())?;
        Ok(Outcome {
            remote: Some(Remote {
                missing: applied.missing.first().copied(),
                dropped: applied.dropped,
            }),
            ..outcome
        })
    }

    /// This replica's awareness record (its client and selection).
    #[must_use]
    pub fn awareness(&self) -> Vec<u8> {
        Awareness {
            client: self.doc.client(),
            selection: self.selection,
        }
        .encode()
    }

    /// A peer's awareness record as rectangles to draw.
    pub fn peer_view(&self, record: &[u8]) -> Result<PeerView, EditError> {
        let a = Awareness::decode(record)?;
        let caret = self.caret_rect(a.selection.head).ok();
        let rects = self.selection_rects(a.selection).unwrap_or_default();
        Ok(PeerView {
            client: a.client,
            caret,
            rects,
        })
    }
}
