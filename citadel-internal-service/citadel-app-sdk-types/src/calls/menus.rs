//! `ui` (`menus`): what the desktop's bar holds for the window an app is in. The app hands its
//! menus over as data and the page draws them, in the bar or as a sheet; a chosen row comes back
//! as `AppEvent::MenuChosen`, and the app acts on it with its own permissions. Plain text only.
//!
//! A list over any bound here is refused whole ([`LIMIT_MENUS`]) and the last one taken stays. In
//! a place with no bar (a tab, a page) a list is taken and not drawn.

use alloc::string::String;
use alloc::vec::Vec;

/// The limit a list over one of the bounds below is refused with.
pub const LIMIT_MENUS: &str = "menus";
/// The limit more than [`MENUS_MAX_PER_S`] changes in a second are refused with.
pub const LIMIT_MENUS_RATE: &str = "menus_rate";
pub const MENUS_MAX: usize = 12;
/// Rows of a menu, lines included.
pub const MENUS_MAX_ROWS: usize = 40;
/// Rows of a menu inside a menu.
pub const MENUS_MAX_INNER_ROWS: usize = 20;
pub const MENUS_MAX_LABEL_CHARS: usize = 40;
pub const MENUS_MAX_NOTE_CHARS: usize = 24;
/// Characters of a window's title.
pub const MENUS_MAX_TITLE_CHARS: usize = 120;
/// Characters of an id, each of `a-z 0-9 . -`.
pub const MENUS_MAX_ID_CHARS: usize = 40;
/// Bytes of one list, as it is sent.
pub const MENUS_MAX_BYTES: u32 = 16 * 1024;
pub const MENUS_MAX_PER_S: u32 = 10;
/// Names the desktop keeps for its own menus.
pub const MENUS_RESERVED: [&str; 3] = ["Window", "Desktop", "Help"];

abi_types! {
    #[serde(rename_all = "snake_case")]
    pub enum MenuMark {
        None,
        /// On.
        Tick,
        /// The one of several that is chosen.
        Radio,
    }

    /// What every app calls the same. `New` and `Close` are the page's in every window. The others it
    /// does itself while the app shows a text field (`ui.text`) and nothing is sent; otherwise the
    /// row is chosen like any other.
    #[serde(rename_all = "snake_case")]
    pub enum MenuRole {
        /// Another window of the app, on no file.
        New,
        Undo,
        Redo,
        Cut,
        Copy,
        Paste,
        SelectAll,
        Find,
        /// Long lines are wrapped; the page marks the row.
        Wrap,
        /// Close the window.
        Close,
    }

    pub struct MenuRow {
        /// Names the row in `AppEvent::MenuChosen`.
        pub id: String,
        pub label: String,
        /// The keys that do the same while the window is in front, "+" between them: `Mod+S`.
        /// `Mod` is Ctrl, and Command on a Mac.
        pub keys: Option<String>,
        pub mark: MenuMark,
        pub enabled: bool,
        /// Said at the row's end.
        pub note: Option<String>,
        pub role: Option<MenuRole>,
    }

    #[serde(rename_all = "snake_case")]
    pub enum MenuInner {
        Row(MenuRow),
        Line,
    }

    #[serde(rename_all = "snake_case")]
    pub enum MenuItemRow {
        Row(MenuRow),
        Line,
        /// A menu inside this one; there is none inside that.
        More { id: String, label: String, rows: Vec<MenuInner> },
    }

    pub struct Menu {
        pub id: String,
        pub label: String,
        pub rows: Vec<MenuItemRow>,
    }

    /// The window's title and its menus, in place of the ones before.
    pub struct SetMenus {
        /// What is open in the window; null where the app's own name says it. A window on a file
        /// has the file's name, whatever this says.
        pub title: Option<String>,
        pub menus: Vec<Menu>,
    }
}

impl MenuRow {
    pub fn new(id: &str, label: &str) -> MenuRow {
        MenuRow {
            id: id.into(),
            label: label.into(),
            keys: None,
            mark: MenuMark::None,
            enabled: true,
            note: None,
            role: None,
        }
    }
}
