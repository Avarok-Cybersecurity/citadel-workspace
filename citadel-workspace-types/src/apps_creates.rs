//! The products an app creates (`creates` in its manifest) and how that declaration is checked.
//!
//! A product is a file the app makes and works on: a note, a board, a drawing. Each is listed
//! under "Create File" by its own short name. The app must also open what it creates (`opens`),
//! so a product made once can always be opened again, by the one declaration that decides that.

use crate::apps_manifest::AppSurface;
use crate::apps_manifest_check::{distinct, plain_text};
use crate::apps_opens::{extension_problem, FileOpens};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Products one app may declare.
pub const MAX_PRODUCTS: usize = 8;
/// Characters in a product's name.
pub const MAX_PRODUCT_NAME_CHARS: usize = 32;
/// Characters in a suggested file name, without its extension.
pub const MAX_FILE_NAME_CHARS: usize = 64;
/// What no file name holds, on any system a file may be saved to.
const NOT_IN_A_FILE_NAME: &str = "/\\:*?\"<>|";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(deny_unknown_fields)]
pub struct ProductCreates {
    /// What "Create File" calls it: plain text, 1 to `MAX_PRODUCT_NAME_CHARS`, each once.
    pub name: String,
    /// The new file's extension, one of the app's `opens.extensions`.
    pub extension: String,
    /// The name a new file is suggested, without its extension: plain text, 1 to
    /// `MAX_FILE_NAME_CHARS`, no path or reserved character, no dot at either end.
    pub file_name: String,
    /// Where the new product is shown: one of the app's `surfaces`.
    pub surface: AppSurface,
    /// Whether it can also stand on a desktop as a small card, in place of its icon: the app
    /// then runs in the card as it would in a window. Only for a product shown in one.
    #[serde(default, skip_serializing_if = "core::ops::Not::not")]
    pub widget: bool,
}

fn file_name_ok(name: &str) -> bool {
    plain_text(name, MAX_FILE_NAME_CHARS, false)
        && !name.contains(|c| NOT_IN_A_FILE_NAME.contains(c))
        && !name.starts_with('.')
        && !name.ends_with('.')
}

fn product_problem(
    product: &ProductCreates,
    opens: &FileOpens,
    surfaces: &[AppSurface],
) -> Option<String> {
    let name = &product.name;
    if !plain_text(name, MAX_PRODUCT_NAME_CHARS, false) {
        return Some(format!(
            "a product's name is not 1 to {MAX_PRODUCT_NAME_CHARS} characters of plain text"
        ));
    }
    if let Some(why) = extension_problem(&product.extension) {
        return Some(format!("\"{name}\": {why}"));
    }
    if !file_name_ok(&product.file_name) {
        return Some(format!("\"{name}\": its file name is not one"));
    }
    if !opens.extensions.contains(&product.extension) {
        return Some(format!("\"{name}\": the app does not open what it creates"));
    }
    if !surfaces.contains(&product.surface) {
        return Some(format!(
            "\"{name}\": its surface is not one the app paints, so nothing would show it"
        ));
    }
    if product.widget && product.surface != AppSurface::DesktopWindow {
        return Some(format!(
            "\"{name}\": a widget stands on a desktop, and its surface is not a window of one"
        ));
    }
    None
}

/// Why `creates` is refused for an app that opens `opens` and paints `surfaces`, or None.
pub fn creates_problem(
    creates: &[ProductCreates],
    opens: Option<&FileOpens>,
    surfaces: &[AppSurface],
) -> Option<String> {
    let count = creates.len();
    if count == 0 || count > MAX_PRODUCTS {
        return Some(format!("{count} products, not 1 to {MAX_PRODUCTS}"));
    }
    let Some(opens) = opens else {
        return Some("the app opens no files, so not what it creates".into());
    };
    if let Some(why) = creates
        .iter()
        .find_map(|p| product_problem(p, opens, surfaces))
    {
        return Some(why);
    }
    if !distinct(creates.iter().map(|p| &p.name)) {
        return Some("two products have the same name".into());
    }
    None
}
