//! The image a selection holds, and changing it: its alternative text, its size and its crop,
//! and moving it elsewhere. An inline image is one atom with no properties of its own in the
//! CRDT, so a changed image is a new atom in its place, with the old one's formatting and
//! marks; one transaction, so one undo step, and one update for every peer.

use super::{done, Ctx, Outcome};
use crate::error::EditError;
use crate::position::{Position, Selection};
use crate::restore::insert_pieces;
use crate::text::paragraph;
use cdoc_crdt::{slice, Doc, Piece};
use cdoc_model::{ImageCrop, Inline, InlineContent, InlineImage, Length};
use std::ops::Range;

/// The image `range` holds when it holds exactly one unit and that unit is an image.
pub(crate) fn image_in(doc: &Doc, range: &Range<usize>) -> Result<Option<Inline>, EditError> {
    if range.len() != 1 {
        return Ok(None);
    }
    Ok(match slice(doc, range.clone())?.pop() {
        Some(Piece::Inline(i)) if matches!(i.content, InlineContent::Image(_)) => Some(i),
        _ => None,
    })
}

/// The selected image replaced by `change` of it, and selected again.
fn change_selected(
    ctx: &mut Ctx<'_, '_>,
    change: impl FnOnce(&mut InlineImage) -> Result<(), EditError>,
) -> Result<Outcome, EditError> {
    let range = ctx.selection.range(ctx.tx.doc)?;
    let Some(mut inline) = image_in(ctx.tx.doc, &range)? else {
        return Err(EditError::NotApplicable("select one image first"));
    };
    if let InlineContent::Image(image) = &mut inline.content {
        change(image)?;
    }
    ctx.tx.delete(range.clone())?;
    insert_pieces(&mut ctx.tx, range.start, &[Piece::Inline(inline)])?;
    selected(ctx.tx.doc, range.start)
}

/// The image at gap `start` selected.
fn selected(doc: &Doc, start: usize) -> Result<Outcome, EditError> {
    let at = |g| Position::at(doc, g).ok_or(EditError::UnknownPosition);
    Ok(done(Selection {
        anchor: at(start)?,
        head: at(start + 1)?,
    }))
}

/// The alternative text of the selected image; empty text removes it.
pub(crate) fn set_alt(ctx: &mut Ctx<'_, '_>, alt: String) -> Result<Outcome, EditError> {
    change_selected(ctx, |image| {
        image.alt = Some(alt).filter(|a| !a.trim().is_empty());
        Ok(())
    })
}

/// The selected image's display size.
pub(crate) fn set_size(
    ctx: &mut Ctx<'_, '_>,
    width: Length,
    height: Length,
) -> Result<Outcome, EditError> {
    if !width.is_positive() || !height.is_positive() {
        return Err(EditError::InvalidArgument("an image needs a positive size"));
    }
    change_selected(ctx, |image| {
        image.width = width;
        image.height = height;
        Ok(())
    })
}

/// The selected image's crop (`None`: all of it), at the scale it is shown at: its box grows
/// or shrinks by what the crop gives back or takes away.
pub(crate) fn set_crop(
    ctx: &mut Ctx<'_, '_>,
    crop: Option<ImageCrop>,
) -> Result<Outcome, EditError> {
    let next = crop.filter(|c| !c.is_none());
    if next.is_some_and(|c| !c.is_valid()) {
        return Err(EditError::InvalidArgument(
            "a crop must leave part of the image",
        ));
    }
    change_selected(ctx, |image| {
        let now = image.crop.unwrap_or_default();
        let (width, height) = now
            .recrop(&next.unwrap_or_default(), image.width, image.height)
            .ok_or(EditError::InvalidArgument(
                "the cropped image would have no size",
            ))?;
        (image.width, image.height, image.crop) = (width, height, next);
        Ok(())
    })
}

/// The image just after `from` moved to `to`, and selected there.
pub(crate) fn move_to(
    ctx: &mut Ctx<'_, '_>,
    from: Position,
    to: Position,
) -> Result<Outcome, EditError> {
    let start = from.index(ctx.tx.doc)?;
    let range = start..start + 1;
    let Some(inline) = image_in(ctx.tx.doc, &range)? else {
        return Err(EditError::NotApplicable("there is no image there to move"));
    };
    let target = to.index(ctx.tx.doc)?;
    paragraph(ctx.tx.doc, &ctx.outline, target)?;
    if range.contains(&target) || target == range.end {
        return selected(ctx.tx.doc, start);
    }
    ctx.tx.delete(range)?;
    let at = if target > start { target - 1 } else { target };
    insert_pieces(&mut ctx.tx, at, &[Piece::Inline(inline)])?;
    selected(ctx.tx.doc, at)
}
