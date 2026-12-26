//! The editor exports: faces sealed for editing and the editor handle. Each method is one line
//! over [`crate::edit_facade`], which is tested natively. Client ids are `u64`, a `BigInt` in
//! JavaScript (`EditorHandle.blank(1n, fonts)`); coordinates are integers in hundredths of a
//! point; records are `Uint8Array`s in the formats of `docs/edit-commands.md`.

mod chunked;
mod collab;
mod context;

use crate::edit_facade::{EditFonts, EditSession, SealedFonts};
use crate::{js, FileExport, ImageStore};
use wasm_bindgen::prelude::*;

/// Faces being gathered for editing.
#[wasm_bindgen]
pub struct EditorFonts(EditFonts);

/// Faces sealed for the page's lifetime; open every editor on one of these.
#[wasm_bindgen]
pub struct EditorSealedFonts(SealedFonts);

#[wasm_bindgen]
impl EditorFonts {
    /// No faces yet; `fallback_family` serves any family not added or aliased.
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new(fallback_family: &str) -> Self {
        Self(EditFonts::new(fallback_family))
    }

    /// Adds a face (TrueType or OpenType bytes).
    #[wasm_bindgen(js_name = addFont)]
    pub fn add_font(&mut self, family: &str, bold: bool, italic: bool, bytes: &[u8]) {
        self.0.add_font(family, bold, italic, bytes);
    }

    /// Serves `target` whenever a document asks for `name`.
    #[wasm_bindgen(js_name = aliasFont)]
    pub fn alias_font(&mut self, name: &str, target: &str) {
        self.0.alias_font(name, target);
    }

    /// Compiles a hyphenation pattern file by its manifest tag (`de-1996`); a language with no
    /// file registered is not hyphenated.
    #[wasm_bindgen(js_name = addPatterns)]
    pub fn add_patterns(&mut self, tag: &str, text: &str) -> Result<(), JsError> {
        self.0.add_patterns(tag, text).map_err(|e| crate::js(&e))
    }

    /// Seals the faces; they are kept for the page's life (seal once, reuse).
    #[must_use]
    pub fn seal(self) -> EditorSealedFonts {
        EditorSealedFonts(self.0.seal())
    }
}

/// A session opened on an imported file, and the import report.
#[wasm_bindgen]
pub struct ImportedEditor {
    session: EditSession,
    report: String,
}

#[wasm_bindgen]
impl ImportedEditor {
    /// `{"report", "problems", "kind"}` as JSON.
    #[must_use]
    #[wasm_bindgen(js_name = reportJson)]
    pub fn report_json(&self) -> String {
        self.report.clone()
    }

    /// The session; this object is spent.
    #[must_use]
    pub fn editor(self) -> EditorHandle {
        EditorHandle(self.session)
    }
}

/// An editing session over one document.
#[wasm_bindgen]
pub struct EditorHandle(pub(crate) EditSession);

#[wasm_bindgen]
impl EditorHandle {
    /// Opens a replica from a CRDT snapshot as client `client` (a `BigInt`).
    pub fn open(
        snapshot: &[u8],
        client: u64,
        fonts: &EditorSealedFonts,
    ) -> Result<EditorHandle, JsError> {
        EditSession::open(snapshot, client, fonts.0)
            .map(Self)
            .map_err(|e| js(&e))
    }

    /// A new blank document as client `client` (a `BigInt`).
    pub fn blank(client: u64, fonts: &EditorSealedFonts) -> Result<EditorHandle, JsError> {
        EditSession::blank(client, fonts.0)
            .map(Self)
            .map_err(|e| js(&e))
    }

    /// Runs a request record; returns the result record.
    pub fn request(&mut self, request: &[u8]) -> Result<Vec<u8>, JsError> {
        self.0.request(request).map_err(|e| js(&e))
    }

    /// The display list of `pages` (zero-based).
    pub fn paint(&self, pages: &[u32]) -> Result<Vec<u8>, JsError> {
        self.0.paint(pages).map_err(|e| js(&e))
    }

    /// The position record nearest `(x, y)` on `page`.
    #[wasm_bindgen(js_name = hitTest)]
    pub fn hit_test(&self, page: u32, x: i32, y: i32) -> Result<Vec<u8>, JsError> {
        self.0.hit_test(page, x, y).map_err(|e| js(&e))
    }

    /// Pages in the document.
    #[wasm_bindgen(js_name = pageCount)]
    #[must_use]
    pub fn page_count(&self) -> usize {
        self.0.page_count()
    }

    /// Page `page`'s `[width, height]`, or nothing past the last page.
    #[wasm_bindgen(js_name = pageSize)]
    #[must_use]
    pub fn page_size(&self, page: u32) -> Option<Vec<i32>> {
        self.0.page_size(page).map(Vec::from)
    }

    /// The full CRDT snapshot.
    #[must_use]
    pub fn snapshot(&self) -> Vec<u8> {
        self.0.snapshot()
    }

    /// The replica's state vector.
    #[wasm_bindgen(js_name = stateVector)]
    #[must_use]
    pub fn state_vector(&self) -> Vec<u8> {
        self.0.state_vector()
    }

    /// What a peer at state vector `sv` lacks.
    #[wasm_bindgen(js_name = encodeDiff)]
    pub fn encode_diff(&self, sv: &[u8]) -> Result<Vec<u8>, JsError> {
        self.0.encode_diff(sv).map_err(|e| js(&e))
    }

    /// Collects the tombstones every peer in `known` (the known-peers record) has seen;
    /// returns the collected record. Call it only when every listed peer is caught up.
    pub fn gc(&mut self, known: &[u8]) -> Result<Vec<u8>, JsError> {
        self.0.gc(known).map_err(|e| js(&e))
    }

    /// Holds an image file of at most `max_bytes` bytes; returns the added-image record.
    #[wasm_bindgen(js_name = addImage)]
    pub fn add_image(&mut self, bytes: &[u8], max_bytes: u32) -> Result<Vec<u8>, JsError> {
        let max = usize::try_from(max_bytes).map_err(|e| js(&e.to_string()))?;
        self.0.add_image(bytes, max).map_err(|e| js(&e))
    }

    /// The document as a file of `kind` (`docx`, `odt`, `md`, `txt` or `pdf`) with the loss
    /// report; image bytes come from the images added here, then from `images`. Options JSON:
    /// `{"kind": "document" | "template"}` for `docx` and `odt`, `{}` for `md` and `txt`,
    /// `{"now": <RFC 3339>}` for `pdf`.
    pub fn export(
        &self,
        kind: &str,
        options_json: &str,
        images: &ImageStore,
    ) -> Result<FileExport, JsError> {
        self.0
            .export(kind, options_json, &images.0)
            .map(|(bytes, report)| FileExport { bytes, report })
            .map_err(|e| js(&e))
    }

    /// A new document from a file of `kind` (`docx`, `odt`, `md` or `txt`) as client
    /// `client` (a `BigInt`); embedded images of at most `max_image_bytes` each are held by
    /// their content ids. Options JSON: `{"limits": <ReadLimits>}` for `docx` and
    /// `odt`, the `md_to_pm` and `txt_to_pm` options for `md` and `txt`.
    #[wasm_bindgen(js_name = fromDocument)]
    pub fn from_document(
        bytes: &[u8],
        kind: &str,
        options_json: &str,
        client: u64,
        fonts: &EditorSealedFonts,
        max_image_bytes: u32,
    ) -> Result<ImportedEditor, JsError> {
        let max = usize::try_from(max_image_bytes).map_err(|e| js(&e.to_string()))?;
        EditSession::from_document(bytes, kind, options_json, client, fonts.0, max)
            .map(|(session, report)| ImportedEditor { session, report })
            .map_err(|e| js(&e))
    }

    /// The image record (`"CDB" 0x01 mime:str bytes:bytes`) of an image the editor holds, for
    /// the canvas painter; an unknown id fails by name.
    pub fn image(&self, content_id: &str) -> Result<Vec<u8>, JsError> {
        self.0.image(content_id).map_err(|e| js(&e))
    }

    /// The list record of every image the editor holds (id, MIME type, size), for warming
    /// a cache.
    #[must_use]
    pub fn images(&self) -> Vec<u8> {
        self.0.images()
    }

    /// The selection's plain text, however long: what Copy puts on the clipboard when the
    /// result record's text was past its cap.
    #[wasm_bindgen(js_name = selectionText)]
    pub fn selection_text(&self) -> Result<String, JsError> {
        self.0.selection_text().map_err(|e| js(&e))
    }

    /// The selection's rectangles record (`"CDR" 0x01`) on `page`: for a page scrolled into
    /// view, since results carry them for the viewport and the dirty pages only.
    #[wasm_bindgen(js_name = selectionRects)]
    pub fn selection_rects(&self, page: u32) -> Result<Vec<u8>, JsError> {
        self.0.selection_rects(page).map_err(|e| js(&e))
    }

    /// The document's styles record: every style of the document with the properties it
    /// resolves to, for the styles gallery.
    pub fn styles(&self) -> Result<Vec<u8>, JsError> {
        self.0.styles().map_err(|e| js(&e))
    }
}
