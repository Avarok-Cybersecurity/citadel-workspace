//! The closed list of capabilities a manifest may declare and an install may grant, by the exact
//! names of design 2.2 and R4.1: the import [`Group`] each one is reached through, the
//! [`GrantCategory`] people decide about it under, and whether it is on by default. One row holds
//! all of it, so a capability without a category does not compile.

use crate::category::GrantCategory;
use crate::ops::Group;
use serde::{Deserialize, Serialize};

macro_rules! capabilities {
    (@default everyday) => { true };
    (@default on_request) => { false };
    ($($variant:ident = $name:literal => $group:ident, $category:ident, $default:ident;)*) => {
        /// One capability. Serialized as its manifest name (`"nodes.read"`).
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
        #[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
        pub enum Capability {
            $(#[serde(rename = $name)] $variant,)*
        }

        impl Capability {
            pub const ALL: &'static [Capability] = &[$(Capability::$variant,)*];

            /// `[self]`, borrowed from [`Self::ALL`] (declaration order is discriminant order).
            pub const fn alone(self) -> &'static [Capability] {
                core::slice::from_ref(&Self::ALL[self as usize])
            }

            /// The manifest name.
            pub const fn name(self) -> &'static str {
                match self { $(Capability::$variant => $name,)* }
            }

            /// The import group whose calls this capability can make.
            pub const fn group(self) -> Group {
                match self { $(Capability::$variant => Group::$group,)* }
            }

            /// What people decide about this capability under. Ours, never the manifest's claim.
            pub const fn category(self) -> GrantCategory {
                match self { $(Capability::$variant => GrantCategory::$category,)* }
            }

            /// Whether a workspace that allows by default allows this without anyone deciding:
            /// it stays inside the workspace and reaches no device on its own.
            pub const fn everyday(self) -> bool {
                match self { $(Capability::$variant => capabilities!(@default $default),)* }
            }

            pub fn from_name(name: &str) -> Option<Capability> {
                match name { $($name => Some(Capability::$variant),)* _ => None }
            }
        }
    };
}

capabilities! {
    Canvas = "canvas" => Canvas, Basics, everyday;
    Ui = "ui" => Ui, Basics, everyday;
    Events = "events" => Events, Basics, everyday;
    Navigate = "navigate" => Navigate, Basics, everyday;
    Log = "log" => Log, Basics, everyday;
    NodesRead = "nodes.read" => Nodes, PagesAndFiles, everyday;
    NodesWrite = "nodes.write" => Nodes, PagesAndFiles, everyday;
    MdEdit = "md.edit" => Md, PagesAndFiles, everyday;
    FilesRead = "files.read" => Files, PagesAndFiles, everyday;
    FilesWrite = "files.write" => Files, PagesAndFiles, everyday;
    ChatRead = "chat.read" => Chat, PeopleAndChat, everyday;
    ChatSend = "chat.send" => Chat, PeopleAndChat, everyday;
    MembersList = "members.list" => Members, PeopleAndChat, everyday;
    StorageUser = "storage.user" => Storage, Basics, everyday;
    StorageScope = "storage.scope" => Storage, PeopleAndChat, everyday;
    StorageNode = "storage.node" => Storage, PeopleAndChat, everyday;
    StorageBlob = "storage.blob" => Storage, PeopleAndChat, everyday;
    StorageFiles = "storage.files" => Storage, PagesAndFiles, everyday;
    StorageLocal = "storage.local" => Storage, Basics, everyday;
    StorageNodeAuthored = "storage.node.authored" => Storage, PeopleAndChat, everyday;
    NetHost = "net.host" => Net, Network, on_request;
    NetHostPrivate = "net.host.private" => Net, Network, on_request;
    NetHostPublic = "net.host.public" => Net, Network, on_request;
    NetServer = "net.server" => Net, Network, on_request;
    IhttpServe = "ihttp.serve" => Ihttp, BetweenMembers, everyday;
    IhttpCall = "ihttp.call" => Ihttp, BetweenMembers, everyday;
    IhttpP2pServe = "ihttp.p2p.serve" => Ihttp, BetweenMembers, on_request;
    IhttpP2pCall = "ihttp.p2p.call" => Ihttp, BetweenMembers, everyday;
    ClipboardRead = "clipboard.read" => Clipboard, ThisDevice, on_request;
    ClipboardWrite = "clipboard.write" => Clipboard, ThisDevice, everyday;
    Notifications = "notifications" => Notify, ThisDevice, everyday;
    Documents = "documents" => Documents, PagesAndFiles, everyday;
    GroupTopicSubscribe = "group.topic.subscribe" => Topic, BetweenMembers, everyday;
    GroupTopicPublish = "group.topic.publish" => Topic, BetweenMembers, everyday;
    CitadelSession = "citadel.session" => Session, Network, on_request;
    Random = "random" => System, Basics, everyday;
    Clock = "clock" => System, Basics, everyday;
    UiConversation = "ui.conversation" => Conversation, Basics, everyday;
    UiText = "ui.text" => Text, Basics, everyday;
    FilesOpened = "files.opened" => Files, PagesAndFiles, everyday;
    WindowPeople = "window.people" => Window, PeopleAndChat, everyday;
}

impl Capability {
    /// Held by every install and declarable by every manifest without listing them: they reach
    /// nothing outside the app's own surface.
    pub const INTRINSIC: [Capability; 5] = [
        Capability::Canvas,
        Capability::Ui,
        Capability::Events,
        Capability::Navigate,
        Capability::Log,
    ];

    pub fn is_intrinsic(self) -> bool {
        Self::INTRINSIC.contains(&self)
    }

    /// The capabilities that open `group`: a module may import `group` only if its manifest
    /// declares at least one of them.
    pub fn opening(group: Group) -> impl Iterator<Item = Capability> {
        Self::ALL
            .iter()
            .copied()
            .filter(move |c| c.group() == group)
    }
}
