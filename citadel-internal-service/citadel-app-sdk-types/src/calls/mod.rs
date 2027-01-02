//! The argument and reply structs of every op, by group. The op table itself is [`crate::ops`].

mod canvas;
pub mod conversation;
mod conversation_look;
mod files;
mod ihttp;
pub mod menus;
mod misc;
mod net;
mod nodes;
pub mod people;
pub mod pixels;
mod storage;
pub mod system;
pub mod text;
pub mod topic;
mod ui;
pub mod work;

pub mod canvas_check;
pub mod session;

pub use crate::suspension::KeepState;
pub use canvas::*;
pub use conversation::{
    ConversationAck, ConversationAnswer, ConversationAside, ConversationCard, ConversationComposer,
    ConversationCopy, ConversationEvent, ConversationFace, ConversationField, ConversationHide,
    ConversationItem, ConversationParty, ConversationRow, ConversationRows, ConversationShow,
    ConversationView,
};
pub use files::*;
pub use ihttp::*;
pub use menus::{Menu, MenuInner, MenuItemRow, MenuMark, MenuRole, MenuRow, SetMenus};
pub use misc::*;
pub use net::*;
pub use nodes::*;
pub use people::{PeopleHere, PersonHere, PersonKind, WindowPeople};
pub use pixels::{CanvasPixelSize, CanvasPixels, PixelPart, PixelSize};
pub use storage::*;
pub use system::{ClockNow, RandomBytes, UnixTime};
pub use text::{
    TextDraft, TextEvent, TextHide, TextKeep, TextMark, TextRead, TextShow, TextShown, TextState,
    TextValue,
};
pub use topic::{TopicClose, TopicEvent, TopicOpen, TopicOpened, TopicPublish};
pub use ui::*;
pub use work::{ReportWork, WorkHost, WorkStep, WorkUnit};

pub use canvas_check::{CanvasDrawError, LIMIT_CANVAS_DRAW};
pub use session::{
    SessionClose, SessionEvent, SessionOpen, SessionSend, SessionState, SessionStatus,
};

use alloc::string::String;

abi_types! {
    /// A reply that is one string.
    pub struct Text {
        pub text: String,
    }

    /// A reply that is opaque bytes.
    pub struct BytesValue {
        pub bytes: crate::Bytes,
    }
}
