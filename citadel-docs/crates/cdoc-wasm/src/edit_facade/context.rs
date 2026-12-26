//! What is at the selection, the table and image frames on a page and where a point lands
//! the caret, as their records (`cdoc_edit::wire::encode_context`, `encode_frames`,
//! `encode_image_frames`, `encode_landing`): for the context menu, resizing tables by their
//! borders, and selecting, resizing, cropping, moving and dropping images.

use super::{text, EditSession};

impl EditSession {
    /// The context record: the link, image and table cell at the selection.
    pub fn context(&self) -> Result<Vec<u8>, String> {
        let context = self.0.context().map_err(|e| text(&e))?;
        Ok(cdoc_edit::wire::encode_context(&context))
    }

    /// The table frames record of the body tables on `page`.
    pub fn table_frames(&self, page: u32) -> Result<Vec<u8>, String> {
        let page = usize::try_from(page).map_err(|e| e.to_string())?;
        let frames = self.0.table_frames(page).map_err(|e| text(&e))?;
        Ok(cdoc_edit::wire::encode_frames(&frames))
    }

    /// The image frames record of the images drawn on `page`.
    pub fn image_frames(&self, page: u32) -> Result<Vec<u8>, String> {
        let page = usize::try_from(page).map_err(|e| e.to_string())?;
        let frames = self.0.image_frames(page).map_err(|e| text(&e))?;
        Ok(cdoc_edit::wire::encode_image_frames(&frames))
    }

    /// The landing record of `(x, y)` on `page`: the gap it puts the caret at, and the caret.
    pub fn landing(&self, page: u32, x: i32, y: i32) -> Result<Vec<u8>, String> {
        let page = usize::try_from(page).map_err(|e| e.to_string())?;
        let landing = self.0.landing(page, x, y).map_err(|e| text(&e))?;
        Ok(cdoc_edit::wire::encode_landing(&landing))
    }
}
