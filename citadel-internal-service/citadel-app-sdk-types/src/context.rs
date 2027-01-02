//! What `app_init` receives: who, where and with what the app is running.

use crate::Capability;
use alloc::collections::BTreeMap;
use alloc::string::String;
use alloc::vec::Vec;

abi_types! {
    /// Where the install runs (design 2.5).
    #[serde(rename_all = "snake_case")]
    pub enum AppScope {
        Workspace,
        Node { node_id: String },
        NodeTree { node_id: String },
        Users { usernames: Vec<String> },
        SelfOnly { username: String },
    }

    #[serde(rename_all = "snake_case")]
    pub enum Surface {
        CanvasPane,
        MdZone { zone_id: String },
        /// A tab of the node's pane; `tab_id` names it among the node's tabs.
        NodeTab { tab_id: String },
        /// The whole page of a node. Empty, so a later field is additive.
        NodePage {},
    }

    pub struct Size {
        pub width: u32,
        pub height: u32,
    }

    pub struct AppContext {
        pub app_id: String,
        pub install_id: String,
        pub scope: AppScope,
        /// The install's grant, sorted. A call outside it answers `ungranted`.
        pub granted: Vec<Capability>,
        pub surface: Surface,
        pub size: Size,
        pub dpr: f32,
        /// Theme token name -> CSS colour/value.
        pub theme: BTreeMap<String, String>,
        pub locale: String,
        pub acting_username: String,
        /// The node whose pane or zone hosts this instance.
        pub node_id: String,
        /// How long `app_close` and the replies it waits on may take before the host ends the
        /// instance: the manifest's `limits.close_grace_ms`, at most `abi::MAX_CLOSE_GRACE_MS`.
        pub close_grace_ms: u32,
        /// The host's ABI minor (`abi::ABI_MINOR` of the host's build). Absent from a host that
        /// predates minors, which is minor 0: that is what `default` decodes it as.
        #[serde(default)]
        pub sdk_abi_minor: u32,
    }
}

impl AppContext {
    pub fn is_granted(&self, cap: Capability) -> bool {
        self.granted.contains(&cap)
    }

    /// Whether the host paints the CW-5 canvas commands and delivers `AppEvent::Activate`.
    pub fn has_canvas_extension(&self) -> bool {
        self.sdk_abi_minor >= crate::abi::ABI_MINOR_CANVAS_EXT
    }

    /// Whether the host puts an app's pixels on its canvas and hands a redirect back. An older
    /// one refuses the calls (`unknown_op`).
    pub fn has_pixels(&self) -> bool {
        self.sdk_abi_minor >= crate::abi::ABI_MINOR_PIXELS
    }

    /// Whether the host has `system` and `conversation`. An older one refuses a module that
    /// imports them before it starts.
    pub fn has_conversation(&self) -> bool {
        self.sdk_abi_minor >= crate::abi::ABI_MINOR_CONVERSATION
    }

    /// Whether the host draws a conversation's look. An older one ignores it.
    pub fn has_look(&self) -> bool {
        self.sdk_abi_minor >= crate::abi::ABI_MINOR_LOOK
    }

    /// Whether the host draws a text field and saves an opened file. An older one refuses a
    /// module that imports `text` before it starts.
    pub fn has_text(&self) -> bool {
        self.sdk_abi_minor >= crate::abi::ABI_MINOR_TEXT
    }

    /// Whether the host says who else is in the app's window. An older one refuses a module that
    /// imports `window` before it starts.
    pub fn has_people(&self) -> bool {
        self.sdk_abi_minor >= crate::abi::ABI_MINOR_PEOPLE
    }

    /// Whether the host draws menus, saves a new file, and keeps what a suspended app hands over.
    /// Under an older one a closed app is gone, so an app must not hold what only it has.
    pub fn has_suspension(&self) -> bool {
        self.sdk_abi_minor >= crate::abi::ABI_MINOR_SUSPENSION
    }

    /// Whether the host takes a report of work handed to other computers. An older one refuses
    /// it as an unknown op, and the app goes on without.
    pub fn has_work(&self) -> bool {
        self.sdk_abi_minor >= crate::abi::ABI_MINOR_WORK
    }
}
