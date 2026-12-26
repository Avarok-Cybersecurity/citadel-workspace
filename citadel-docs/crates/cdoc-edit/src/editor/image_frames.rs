//! The images drawn on a page, for hovering, selecting, resizing and cropping them over the
//! page, and where a point would put the caret (where a dropped or dragged image lands).

use super::Editor;
use crate::commands::image_in;
use crate::error::EditError;
use crate::position::Position;
use cdoc_layout::{Pt100, Rect};
use cdoc_model::{ContentId, ImageCrop, InlineContent, Length};

/// An image where a page draws it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImageFrame {
    /// The gap before it.
    pub from: Position,
    /// The gap after it.
    pub to: Position,
    /// The box it is shown in, page space (a cropped image's crop is outside it).
    pub rect: Rect,
    /// Its bytes' content id.
    pub content_id: ContentId,
    /// Display width, as the model holds it.
    pub width: Length,
    /// Display height.
    pub height: Length,
    /// The part of the picture shown; `None` for all of it.
    pub crop: Option<ImageCrop>,
    /// The selection is exactly this image.
    pub selected: bool,
}

/// Where a point puts the caret: the gap, and the caret there.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Landing {
    /// The gap.
    pub at: Position,
    /// The caret's page.
    pub page: usize,
    /// The caret.
    pub caret: Rect,
}

impl Editor<'_> {
    /// The images page `page` draws, in drawing order.
    pub fn image_frames(&self, page: usize) -> Result<Vec<ImageFrame>, EditError> {
        if page >= self.page_count() {
            return Err(EditError::NoPage(page));
        }
        let doc = &self.doc;
        let selection = self.selection.range(doc)?;
        let mut out = Vec::new();
        for spot in self.geometry.images_on(page) {
            let range = spot.from.index(doc)?..spot.to.index(doc)?;
            let Some(inline) = image_in(doc, &range)? else {
                continue;
            };
            let InlineContent::Image(image) = inline.content else {
                continue;
            };
            out.push(ImageFrame {
                from: spot.from,
                to: spot.to,
                rect: spot.rect,
                content_id: image.content_id,
                width: image.width,
                height: image.height,
                crop: image.crop,
                selected: range == selection,
            });
        }
        Ok(out)
    }

    /// Where `(x, y)` on `page` would put the caret, and the caret there.
    pub fn landing(&self, page: usize, x: Pt100, y: Pt100) -> Result<Landing, EditError> {
        let at = self.hit_test(page, x, y)?;
        let (page, caret) = self.caret_rect(at)?;
        Ok(Landing { at, page, caret })
    }
}
