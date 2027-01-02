//! The safe wrappers, one module per capability group. `canvas`, `log` and `system` answer
//! `Result<_, Refused>` at once; every other group answers a [`crate::Pending`].

pub mod canvas;
pub mod conversation;
pub mod log;
pub mod menus;
pub mod misc;
pub mod net;
pub mod nodes;
pub mod pixels;
pub mod storage;
pub mod suspension;
pub mod system;
pub mod text;
pub mod ui;
pub mod window;
pub mod work;

pub use misc::{chat, clipboard, documents, events, files, members, navigate, notify};
pub use nodes::md;
