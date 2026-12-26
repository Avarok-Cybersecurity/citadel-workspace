//! The context-menu methods of `EditorHandle`, each one line over [`crate::edit_facade`].

use super::EditorHandle;
use crate::js;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl EditorHandle {
    /// The context record (`"CDX" 0x02`): the link around the caret, the image selected or
    /// beside the caret, the caret's table cell (docs/edit-commands.md).
    pub fn context(&self) -> Result<Vec<u8>, JsError> {
        self.0.context().map_err(|e| js(&e))
    }

    /// The table frames record (`"CDF" 0x01`) of the body tables on `page`: each table's
    /// sizes and its cells' boxes, for resizing columns and rows by their borders.
    #[wasm_bindgen(js_name = tableFrames)]
    pub fn table_frames(&self, page: u32) -> Result<Vec<u8>, JsError> {
        self.0.table_frames(page).map_err(|e| js(&e))
    }

    /// The image frames record (`"CDM" 0x01`) of the images drawn on `page`: each image's
    /// gaps, box, size and crop, and whether it is the selection.
    #[wasm_bindgen(js_name = imageFrames)]
    pub fn image_frames(&self, page: u32) -> Result<Vec<u8>, JsError> {
        self.0.image_frames(page).map_err(|e| js(&e))
    }

    /// The landing record (`"CDN" 0x01`) of `(x, y)` (Pt100) on `page`: where the caret
    /// would go, for showing where a dragged or dropped image lands.
    pub fn landing(&self, page: u32, x: i32, y: i32) -> Result<Vec<u8>, JsError> {
        self.0.landing(page, x, y).map_err(|e| js(&e))
    }
}
