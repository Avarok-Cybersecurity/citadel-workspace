//! What an app leaves behind when its window is closed and it cannot stop cleanly, and what it is
//! started from when the person resumes it.
//!
//! When a person closes a window the host calls [`crate::abi::EXPORT_STOP`], where the module has
//! it, and reads one [`StopAnswer`]. An app that can stop is closed and gone. One that cannot
//! hands over a [`Kept`]; it is closed with `CloseReason::Suspended`, the host keeps the bytes on
//! the person's own device, sealed, and starts the app from them (a [`StartedFrom`]) when
//! it is resumed. All of it happens within the install's `close_grace_ms`.

use crate::Bytes;
use alloc::string::String;

/// The largest [`Kept`] a host takes; a larger one is refused.
pub const KEPT_MAX_BYTES: u32 = 1024 * 1024;
/// The limit a larger one is refused with.
pub const LIMIT_KEPT: &str = "kept";
/// Characters of a suspended app's line; a longer one is cut.
pub const TOOLTIP_MAX_CHARS: usize = 80;

abi_types! {
    /// An app's own state. Only the app reads `bytes`; a person can save them as a file, when the
    /// app itself is gone or cannot read them any more.
    pub struct Kept {
        /// The app's own number for how `bytes` are written.
        pub version: u32,
        pub bytes: Bytes,
    }

    /// What an app is started from.
    pub struct Suspension {
        pub kept: Kept,
        /// The version of the app that kept it.
        pub app_version: String,
    }

    /// In the map `app_init` reads, beside what `AppContext` names: there only when the person
    /// resumes the app. The SDK hands it to `App::start_from`. ABI minor 6.
    pub struct StartedFrom {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub suspension: Option<Suspension>,
    }

    /// What `app_stop` answers.
    pub struct StopAnswer {
        /// Nothing would be lost: the app is closed, and nothing of it stays.
        pub clean: bool,
        /// Why the app could not say, or could not hand over what it has.
        pub failed: Option<String>,
        /// One line of plain text for the suspended app: "3 lines not saved".
        pub tooltip: String,
        pub kept: Option<Kept>,
    }

    /// Keep this in place of what was kept before, in case the app ends without being asked.
    pub struct KeepState {
        pub kept: Kept,
    }
}
