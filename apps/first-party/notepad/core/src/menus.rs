//! What the desktop's bar holds for a note's window.

use crate::note::Note;
use crate::note_fresh::UNTITLED;
use citadel_app_sdk_types::calls::menus::{Menu, MenuItemRow, MenuRole, MenuRow};

/// The row that saves, as it comes back when it is chosen.
pub const SAVE: &str = "save";

/// The window's title and menus. A note of a file has the file's name without being told.
pub fn of(note: &Note) -> (Option<String>, Vec<Menu>) {
    let writes = note.is_fresh() || note.saves.is_some();
    let save = if note.is_fresh() { "Save…" } else { "Save" };
    let row = |id: &str, label: &str, keys: Option<&str>, role: Option<MenuRole>, enabled: bool| {
        MenuItemRow::Row(MenuRow {
            keys: keys.map(Into::into),
            role,
            enabled,
            ..MenuRow::new(id, label)
        })
    };
    let edit = |id: &str, label: &str, keys: &str, role: MenuRole, enabled: bool| {
        row(id, label, Some(keys), Some(role), enabled)
    };
    let menu = |id: &str, label: &str, rows: Vec<MenuItemRow>| Menu {
        id: id.into(),
        label: label.into(),
        rows,
    };
    let menus = vec![
        menu(
            "file",
            "File",
            vec![
                row(SAVE, save, Some("Mod+S"), None, writes),
                MenuItemRow::Line,
                row("close", "Close", None, Some(MenuRole::Close), true),
            ],
        ),
        menu(
            "edit",
            "Edit",
            vec![
                edit("undo", "Undo", "Mod+Z", MenuRole::Undo, writes),
                edit("redo", "Redo", "Mod+Shift+Z", MenuRole::Redo, writes),
                MenuItemRow::Line,
                edit("cut", "Cut", "Mod+X", MenuRole::Cut, writes),
                edit("copy", "Copy", "Mod+C", MenuRole::Copy, true),
                edit("paste", "Paste", "Mod+V", MenuRole::Paste, writes),
                MenuItemRow::Line,
                edit("all", "Select all", "Mod+A", MenuRole::SelectAll, true),
                edit("find", "Find…", "Mod+F", MenuRole::Find, true),
            ],
        ),
        menu(
            "view",
            "View",
            vec![row(
                "wrap",
                "Wrap long lines",
                None,
                Some(MenuRole::Wrap),
                true,
            )],
        ),
    ];
    (note.is_fresh().then(|| UNTITLED.into()), menus)
}
