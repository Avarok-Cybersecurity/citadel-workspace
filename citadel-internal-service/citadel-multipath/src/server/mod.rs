//! The server's half of `ServerPath` (part 3): the mailbox, the device
//! directory and forwarding, as a pure service over a store, the live sessions and
//! a notifier. A workspace server hosts it on each device's C2S channel.

mod core;
pub mod mailbox;
pub mod notice;
pub mod proto;
pub mod service;
#[cfg(feature = "std")]
mod shared;
pub mod wake;

pub use self::core::{Expiry, MailboxCore};
pub use mailbox::{
    expires_at, item_bytes, Expired, MailboxLimits, MailboxStore, Quota, QuotaKind, StoreError,
};
pub use notice::{tell_watchers, ListingChanged, LISTING_NOTICE_TAG};
pub use proto::{
    is_server_frame, refuse, Answer, Conversation, Op, Refusal, ServerFrame, SERVER_FRAME_TAG,
};
pub use service::{DepositNotifier, KeyVerifier, NoDepositNotifier, Router, Service};
#[cfg(feature = "std")]
pub use shared::SharedMailbox;
pub use wake::{WakeArrived, WakeStyle, WAKE_NOTICE_TAG};
