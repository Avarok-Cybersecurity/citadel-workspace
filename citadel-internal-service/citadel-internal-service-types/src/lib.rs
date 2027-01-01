use citadel_internal_service_macros::{Cid, IsError, IsNotification, RequestId};
use citadel_types::crypto::PreSharedKey;
pub use citadel_types::prelude::{
    ConnectMode, MemberState, MessageGroupKey, ObjectId, ObjectTransferStatus, SecBuffer,
    SecurityLevel, SessionSecuritySettings, TransferType, UdpMode, UserIdentifier,
    VirtualObjectMetadata,
};

use custom_debug::Debug;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use uuid::Uuid;

/// The UDP mode of every sign-in the agent makes for itself: after registering, by identity, on
/// recovery and for a paired device. Enabled: the session's datagram channel rides its
/// WebTransport datagrams where both ends have them, and falls back to the reliable path where
/// not. The page's own sign-in asks the same (`auth-operations.ts`).
pub const SIGN_IN_UDP_MODE: UdpMode = UdpMode::Enabled;

#[cfg(feature = "typescript")]
use ts_rs::TS;

mod chat_level;
mod conversation;
mod conversation_api;
mod group_delivery;
mod group_drop;
mod group_refusal;
mod group_responses;
mod group_responses_more;
pub use group_responses::*;
pub use group_responses_more::*;
mod admission;
mod app_notices;
pub use app_notices::{
    AppNotice, AppNoticeAccepted, AppNoticeFailure, AppNoticeNotification, AppNoticeRefusal,
};
mod app_session;
pub use app_session::*;
mod handover;
mod handover_order;
mod identity;
mod kept_files;
mod kept_messages;
mod link_preview;
pub use identity::*;
pub use link_preview::{
    LinkPreview, LinkPreviewFailure, LinkPreviewImage, LinkPreviewRefusal, LinkPreviewResponse,
};
mod peer_identity;
pub use peer_identity::*;
mod account_devices;
pub use account_devices::*;
mod mailbox;
pub use mailbox::*;
mod device_pairing;
pub use device_pairing::*;
mod account_proof;
mod apps_ihttp;
mod apps_kv;
mod apps_net;
mod apps_settings;
mod browser_console;
mod connect_failure;
mod contacts_removed;
mod failure_reason;
mod held_transfers;
mod machine_stats;
mod multi_window;
mod notices;
mod operator_stats;
mod pulled_read;
mod received_file_action;
pub use account_proof::{
    AccountCopySignature, AccountProof, AccountProofAnswer, AccountProofChallenge, AccountProofStep,
};
mod record_copies;
pub use record_copies::{RecordCopies, RecordCopy, RecordCopyOutcome};
mod account_records;
mod recovery_root;
mod removal_note;
mod unsent_apart;
pub use account_records::AccountRecords;
pub use recovery_root::{RecoveryRoot, RecoveryRootState};
pub use removal_note::{RemovalAct, RemovalNote, SettledRemoval};
pub use unsent_apart::UnsentApart;
mod resume;
mod server_link;
mod sign_in;
mod sign_in_ceremony;
mod sign_in_wire;
mod supervisor;
mod topology;
mod tray_network;
mod tray_vpn;
mod turn;
mod turn_test;
mod volunteer;
/// VPN: this account's choices, the tunnel's state, and this agent's support.
pub mod vpn;
mod vpn_act;
mod vpn_block;
mod vpn_live;
pub mod vpn_offer;
mod vpn_own_traffic;
mod vpn_records;
mod vpn_status;
#[cfg(test)]
mod vpn_wire_tests;
pub use chat_level::{ChatSecurityLevel, PeerSecurityMinimum};
mod updates;
pub mod wire_bytes;
pub use admission::{AdmissionChallengeWire, AdmissionProviderWire};
pub use apps_ihttp::{
    IhttpFrameNotification, IhttpSendAccepted, IhttpSendFailure, IhttpSendRefusal,
};
pub use apps_kv::{
    AppKvFailure, AppKvNamespace, AppKvOp, AppKvRefusal, AppKvResponse, AppKvResult,
    APP_KV_ENTRY_OVERHEAD_BYTES, APP_KV_LIST_PAGE, APP_KV_MAX_KEY_BYTES, APP_KV_MAX_TOTAL_BYTES,
    APP_KV_MAX_VALUE_BYTES,
};
pub use apps_net::{
    AppFetchFailure, AppFetchLimit, AppFetchRefusal, AppFetchResponse, AppFetchStreamChunk,
    AppFetchStreamEnd, AppFetchStreamHead, AppFetchUnavailable, AppHttpHeader, AppHttpRequest,
    AppNetGrant, AppNetUsage,
};
pub use apps_settings::{AppsAgentSettings, AppsAgentSettingsFailure};
pub use browser_console::{BrowserConsoleEntry, BrowserConsoleSource};
pub use contacts_removed::{ContactRemovedBy, ContactsRemovedNotification, RemovedContact};
pub use conversation::{
    Attachment, ConversationMessage, ConversationMetadata, ConversationPage, MessagePatch,
    MessageStatus, MessageType, PageTimestamps, Reaction, TransferMode, TransferState,
};
pub use conversation_api::{
    AccountPreferences, AccountPreferencesResponse, ConversationEvent, ConversationEventKind,
    ConversationFailure, ConversationListResponse, ConversationPageResponse, ConversationUpdated,
    NotificationPreview, PeerRetention, Retention,
};
pub use failure_reason::FailureReason;
pub use group_delivery::{
    GroupMessageResponse, GroupOwnershipTransferredNotification, GroupRestoredNotification,
    JoinedGroupOwner,
};
pub use group_drop::GroupMessageDroppedNotification;
pub use group_refusal::GroupMessageRefusedNotification;
pub use handover::{
    AccountRecord, AccountRecordKey, AccountRecordsExported, AccountRecordsImported,
    HandoverFailure, HandoverRefusal, HandoverRefusalDetail, LeaseHolder, LeaseIntent,
    RecordGeneration, WriterLease, WriterLeaseState,
};
pub use held_transfers::{
    FinishedFileTransfer, HeldFileTransfersFailure, HeldFileTransfersSuccess,
};
pub use kept_files::{
    KeptFile, KeptFileName, KeptFileSettled, KeptFileTaken, KeptFiles, KeptFilesAnswer,
    KeptFilesStep,
};
pub use kept_messages::{
    EarlierMessages, KeptConversation, KeptMessages, KeptMessagesAnswer, KeptMessagesStep,
    KeptMessagesTaken, KeptRecord,
};
pub use machine_stats::{
    AgentFigures, CpuUse, MachineFigures, MachineStatsFailure, MachineStatsResponse,
};
pub use multi_window::{
    AgentCapabilities, AttachProof, ClientCapabilities, SendReliableAccepted, SessionAttached,
    SessionRole, SessionRoleNotification,
};
pub use notices::{
    AccountRow, NativeNotice, NoticeFailure, NoticeKind, NoticeRows, NoticeTarget,
    NoticesHeardNotification,
};
pub use operator_stats::{
    OperatorStatsAction, OperatorStatsFailure, OperatorStatsRefusal, OperatorStatsResponse,
};
pub use pulled_read::{ReadPulledFileChunkFailure, ReadPulledFileChunkSuccess};
pub use received_file_action::{
    ReceivedFileActionFailure, ReceivedFileActionKind, ReceivedFileActionSuccess,
    ReceivedFileRefusal,
};
pub use resume::{ResumeCredentialExpired, SessionDot, SessionRowStatus};
pub use server_link::{
    ServerConnectionLost, ServerReconnectFailed, ServerReconnected, SignedOutSession,
};
pub use sign_in::{
    RecoverAccountFailure, RecoverAccountSuccess, RecoveryCodes, SecurityKeyAnswerFailure,
    SecurityKeyAnswerSuccess, SecurityKeyChallengeNotification, SecurityKeyPurpose,
    SignInManagementFailure, SignInManagementSuccess, StepUp,
};
pub use sign_in_ceremony::SecurityKeyCeremony;
pub use sign_in_wire::{
    FactorKind, SignInCredential, SignInManagementOp, SignInManagementOutcome, SignInPolicy,
};
pub use supervisor::{RetryReason, RetryTarget, SupervisorNotification, SupervisorState};
pub use topology::*;
pub use tray_network::{NetworkUsage, TrafficBytes};
pub use tray_vpn::{TrayVpn, TrayVpnAction};
pub use turn::{IceServer, P2pPathReport, PeerTurnConfig, RelayReport, TurnPolicy};
pub use turn_test::{
    summarize as summarize_turn_test, TurnTestAttempt, TurnTestFailure, TurnTestRefusal,
    TurnTestResponse, TurnTestTransport,
};
pub use updates::{UpdateAvailable, UpdateInstall, UpdateStatus};
pub use volunteer::{
    PeerRelayConsent, VolunteerMode, VolunteerSettings, VolunteerSettingsFailure,
    VolunteerSettingsInfo, VolunteerStopReason, VolunteerTunnelEvent, VolunteerTunnelNotification,
};
pub use vpn::{VpnFailure, VpnSettings, VpnSupport, VpnView};
pub use vpn_block::{VpnBlock, VpnBlockFailure, VpnBlockFailureReason};
pub use vpn_offer::{VpnOffer, VpnOfferFailure, VpnOfferView};
pub use vpn_records::{VpnCannotWrite, VpnCannotWriteWhy, VpnLendRecords};

/// The `LocalDBGetKVFailure` message that means "no such key", as opposed to a
/// real backend error.
///
/// It is the pivot of a distinction the whole messaging queue rests on: a read
/// that found nothing is an empty map to be initialised, while a read that
/// FAILED must not be. Both sides live in different crates — the agent's
/// `local_db/get_kv.rs` writes it, the connector's `messenger/backend.rs`
/// compares against it — so it was a string literal typed out twice, matched
/// with `==`. A reworded message would not break a build or a test; it would
/// silently turn every genuine miss into a hard error, or a rename in the other
/// direction turn every error into "empty", which is the exact failure mode
/// that has already been fixed five times in the agent's request handlers.
pub const KEY_NOT_FOUND: &str = "Key not found";

/// The identity of these wire types (see build_types_hash.rs): equal in two
/// binaries exactly when they were built from the same type shapes.
pub const TYPES_HASH: &str = env!("CITADEL_TYPES_HASH");

/// Length only, for material that is the user's own content.
///
/// `bytes_debug_fmt` below shows the first and last five bytes, which is the right
/// trade for a key, a ratchet sample or a file chunk: it identifies the value
/// without disclosing anything a reader could use.
///
/// It is the wrong trade for a decrypted message BODY. The first five bytes of a
/// chat message are its opening word, and across a log they are a great many
/// opening words. The agent exists to keep this material off disk; a sample of it
/// in a log line is still the material.
///
/// The length is kept deliberately. It is what distinguishes an empty body from a
/// truncated one from a whole one, which is the question a delivery bug actually
/// asks, and it discloses nothing beyond what the ciphertext length already does.
pub fn plaintext_debug_fmt<T: AsRef<[u8]>>(
    val: &T,
    f: &mut std::fmt::Formatter,
) -> std::fmt::Result {
    write!(f, "{{Plaintext(len: {}, redacted)}}", val.as_ref().len())
}

/// For an optional secret: says whether there is one, never what it is.
pub fn secret_debug_fmt<T>(val: &Option<T>, f: &mut std::fmt::Formatter) -> std::fmt::Result {
    match val {
        Some(_) => f.write_str("Some(<redacted>)"),
        None => f.write_str("None"),
    }
}

pub fn bytes_debug_fmt<T: std::fmt::Debug + AsRef<[u8]>>(
    val: &T,
    f: &mut std::fmt::Formatter,
) -> std::fmt::Result {
    const SAMPLE_ENDS_COUNT: usize = 5;
    let slice = val.as_ref();
    let len = slice.len();
    if len <= (SAMPLE_ENDS_COUNT * 2) {
        return write!(f, "{{BytesLike(len: {len}. values: {slice:?})}}");
    }

    // Get the first and last 5 bytes
    let sample_ending_boundary = len.saturating_sub(SAMPLE_ENDS_COUNT);
    let first_bytes: &[u8] = &slice[..SAMPLE_ENDS_COUNT];
    let last_bytes: &[u8] = &slice[sample_ending_boundary..];

    write!(f, "{{BytesLike(len: {len}. First {SAMPLE_ENDS_COUNT} bytes: {first_bytes:?}. Last {SAMPLE_ENDS_COUNT} bytes: {last_bytes:?})}}")
}

pub fn map_debug_fmt<T, K, V>(map: &T, f: &mut std::fmt::Formatter) -> std::fmt::Result
where
    T: ?Sized,
    for<'a> &'a T: IntoIterator<Item = (&'a K, &'a V)>,
    K: std::fmt::Display,
    V: std::fmt::Debug + AsRef<[u8]>,
{
    write!(f, "{{MapLike: ")?;

    // Use a peekable iterator to handle the trailing comma correctly.
    let mut iter = map.into_iter().peekable();

    while let Some((k, v)) = iter.next() {
        write!(f, "(K: {k}, V: ")?;
        // `v` is a `&V`. Because `V: AsRef<[u8]>`, `&V` also implements `AsRef<[u8]>`.
        // So we can pass `v` directly to our helper.
        bytes_debug_fmt(v, f)?;
        write!(f, ")")?;

        // Only write a comma if this is not the last item.
        if iter.peek().is_some() {
            write!(f, ", ")?;
        }
    }

    write!(f, "}}")
}

/// Thread-safe wrapper for UUID that can be atomically updated
#[derive(Debug)]
pub struct AtomicUuid {
    high: AtomicU64,
    low: AtomicU64,
}

impl AtomicUuid {
    pub fn new(uuid: Uuid) -> Self {
        let bytes = uuid.as_bytes();
        let high = u64::from_be_bytes(bytes[0..8].try_into().unwrap());
        let low = u64::from_be_bytes(bytes[8..16].try_into().unwrap());

        Self {
            high: AtomicU64::new(high),
            low: AtomicU64::new(low),
        }
    }

    pub fn load(&self, ordering: Ordering) -> Uuid {
        let high = self.high.load(ordering);
        let low = self.low.load(ordering);

        let mut bytes = [0u8; 16];
        bytes[0..8].copy_from_slice(&high.to_be_bytes());
        bytes[8..16].copy_from_slice(&low.to_be_bytes());

        Uuid::from_bytes(bytes)
    }

    pub fn store(&self, uuid: Uuid, ordering: Ordering) {
        let bytes = uuid.as_bytes();
        let high = u64::from_be_bytes(bytes[0..8].try_into().unwrap());
        let low = u64::from_be_bytes(bytes[8..16].try_into().unwrap());

        self.high.store(high, ordering);
        self.low.store(low, ordering);
    }
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct ConnectSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    /// The identity an account registered with (`ConnectIdentity`); absent for a typed
    /// password's account and from an older agent.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub identity: Option<AccountIdentity>,
    /// Until when this device stays signed in across dropped links without the account's
    /// factors (Unix milliseconds, UTC): the resume credential this sign-in was granted.
    /// Absent when none was asked for or the server issues none.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null", optional))]
    pub resume_valid_until_utc: Option<u64>,
    /// The longest the server lets a device stay signed in that way, in seconds; absent when
    /// it issues no resume credentials.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub resume_max_lifetime_s: Option<u32>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct ConnectFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
    /// Why, when the UI can act on it: the server's admission check (a Turnstile token) refused
    /// the attempt. Absent for every other failure.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub reason_code: Option<FailureReason>,
    /// The check to show before trying again, when the server's `admission_required` refusal
    /// published one (PUBLIC: see `AdmissionChallengeWire`). Absent for every other failure,
    /// from a server that publishes none, and from an older agent.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub admission_challenge: Option<AdmissionChallengeWire>,
    /// Whether asking again may be answered otherwise: the server was not reached or not ready,
    /// rather than refusing. This agent always says (`ConnectFailure::new`); absent only from an
    /// older one, and then read as a refusal: nothing said that asking again helps.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    retryable: Option<bool>,
}

/// Returned when a Connect request is made for a session that is already active.
/// This allows the frontend to gracefully handle the case where the user is already
/// connected (e.g., from another tab or auto-reconnect) without treating it as an error.
#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct SessionAlreadyActive {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub username: String,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct RegisterSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    /// The account's 24-word recovery phrase, to show the user once. It also recovers the
    /// account's files: its seed is the root of the account's RE-VFS key. A server that issues
    /// none is a registration failure. With `connect_after_register` this response is sent
    /// before the connect's own.
    pub recovery_phrase: RecoveryCodes,
    /// The identity and the server pinned by a `RegisterIdentity`; absent for `Register`.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub identity: Option<AccountIdentity>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct RegisterFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
    /// Why, when the UI can act on it: the server's admission check (a Turnstile token) refused
    /// the attempt. Absent for every other failure.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub reason_code: Option<FailureReason>,
    /// The check to show before trying again, when the server's `admission_required` refusal
    /// published one (PUBLIC: see `AdmissionChallengeWire`). Absent for every other failure,
    /// from a server that publishes none, and from an older agent.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub admission_challenge: Option<AdmissionChallengeWire>,
    /// With `UsernameHeldForAnotherServer`: the server this agent's account of that username
    /// is on, as a Connect names it. Absent for every other failure.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub held_for_server: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct ServiceConnectionAccepted {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    /// This agent supervises its hosted accounts' peer connections (redialling them with
    /// no window open), so a window must not auto-connect for them: it sends
    /// `ConfigCommand::Interest` instead.
    pub supervises_p2p: bool,
    /// This agent stages a browser file in chunks (`StageUploadChunk`) and sends it with
    /// `FileSource::StagedUpload`, up to its staging ceiling.
    pub stages_uploads: bool,
    /// This agent can open a native file dialog (`PickFile`). A build without the
    /// `native-dialogs` feature refuses every `PickFile`, so a UI that knows this up front
    /// shows its in-page picker instead of a button that cannot work.
    pub native_picker: bool,
    /// This agent takes a window's console lines (`BrowserConsole`) into the session's opt-in
    /// diagnostic logs.
    pub browser_console: bool,
    /// This agent answers the Citadel apps requests (`AppFetch`, `AppKv`, `IhttpSend` and
    /// their companions).
    pub apps: bool,
    /// This agent keeps an account's conversation with itself (the scratchpad, `peer_cid ==
    /// cid`) and never sends any of it: no P2P command, and ILM refuses the account's own CID.
    /// An agent without this would queue a note to the account's own CID, so a window offers
    /// the scratchpad only when it is true.
    pub notes_to_self: bool,
    /// This agent fetches link previews (`FetchLinkPreview`) and carries them with messages
    /// (`ConversationSend.link_preview`). An older agent does not say, which reads as false.
    #[serde(default)]
    pub link_previews: bool,
    /// This agent's `TYPES_HASH`. A page compares it with its WASM client's and,
    /// when they differ, says the two are out of step before anything fails to
    /// decode.
    pub types_hash: String,
    /// This agent takes the files a browser kept while it was away (`KeptFiles`). False from an
    /// agent that does not say: those files stay in the browser.
    #[serde(default)]
    pub takes_kept_files: bool,
    /// The same for the conversations a browser kept (`KeptMessages`).
    #[serde(default)]
    pub takes_kept_messages: bool,
    /// This agent imports the window's values a handover carries (`AccountRecordKey::PageValues`).
    /// False from an agent that does not say: the page strips them before importing there.
    #[serde(default)]
    pub takes_page_values: bool,
    /// This agent lends its accounts' file keys and never its vault
    /// (`ExportAccountRecords::with_file_keys`). False from an agent that does not say.
    #[serde(default)]
    pub lends_file_keys: bool,
    /// This agent answers `ListRecordCopies`. False from an agent that does not say.
    #[serde(default)]
    pub lists_record_copies: bool,
    /// This agent answers only programs of the person who runs it, and checks it for every
    /// connection. False where it cannot, or was told not to.
    #[serde(default)]
    pub connection_owner_checked: bool,
    /// This agent copies an account only to a connection that has shown it has it
    /// (`AccountProof`). False from an agent that does not say.
    #[serde(default)]
    pub takes_account_proofs: bool,
    /// This agent's VPN support. Absent from an agent built without VPN, and from one that does
    /// not say: a window shows no VPN section then.
    #[serde(default)]
    pub vpn: Option<VpnSupport>,
    /// This agent reads the computer it runs on (`MachineStats`). False from an agent that does
    /// not say, which would not answer, and from the page's own, which cannot.
    #[serde(default)]
    pub machine_stats: bool,
}

impl ServiceConnectionAccepted {
    /// What this agent says first on every socket: it stages browser uploads, supervises
    /// peer connections when `supervises_p2p`, offers a native file dialog when
    /// `native_picker`, takes console lines when `browser_console`, fetches link previews when
    /// `link_previews`, and answers only its own user's programs when `connection_owner_checked`.
    pub fn greeting(
        connection: Uuid,
        supervises_p2p: bool,
        native_picker: bool,
        browser_console: bool,
        link_previews: bool,
        connection_owner_checked: bool,
        vpn: Option<VpnSupport>,
    ) -> InternalServiceResponse {
        InternalServiceResponse::ServiceConnectionAccepted(Self {
            cid: 0,
            request_id: Some(connection),
            supervises_p2p,
            stages_uploads: true,
            native_picker,
            browser_console,
            apps: true,
            notes_to_self: true,
            link_previews,
            types_hash: TYPES_HASH.to_string(),
            takes_kept_files: cfg!(not(target_arch = "wasm32")),
            takes_kept_messages: cfg!(not(target_arch = "wasm32")),
            takes_page_values: true,
            lends_file_keys: cfg!(not(target_arch = "wasm32")),
            lists_record_copies: cfg!(not(target_arch = "wasm32")),
            connection_owner_checked,
            takes_account_proofs: cfg!(not(target_arch = "wasm32")),
            vpn,
            machine_stats: cfg!(not(target_arch = "wasm32")),
        })
    }
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MessageSendSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub peer_cid: Option<u64>,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MessageSendFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MessageNotification {
    // The DECRYPTED body of a peer-to-peer message.
    //
    // This was the only `Vec<u8>` in this file with no debug formatter, and
    // `kernel/ext.rs` logs every response with `{:?}`. At `RUST_LOG=debug` --
    // which is the first thing an operator raises when diagnosing delivery --
    // the full plaintext of every message the agent handled went to the log,
    // and from there to whatever collects it and to whatever gets pasted into
    // an issue. The agent exists to keep this material off disk and off the
    // wire; putting it in a log line one level away defeats that.
    //
    // `bytes_debug_fmt` prints the length and the first and last five bytes,
    // which is what every other byte field in this file already does.
    #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
    #[debug(with = plaintext_debug_fmt)]
    #[serde(with = "crate::wire_bytes")]
    pub message: Vec<u8>,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    pub request_id: Option<Uuid>,
}

/// A media session is live and frames may now be sent.
#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MediaSessionOpened {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    /// True when frames travel over UDP. False means the peer connected without
    /// UdpMode Enabled and there is no datagram path — the caller should tell
    /// the user the call cannot start rather than silently sending nothing.
    pub unreliable: bool,
    /// Largest frame the transport will accept, so the encoder can be capped to
    /// something that will actually fit rather than failing per frame.
    pub max_frame_bytes: u32,
    /// What the session is attached to; none from an agent that does not say.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub binding: Option<MediaBinding>,
    pub request_id: Option<Uuid>,
}

/// What a media session is attached to.
///
/// `peer_connection` names the connection to the peer that carries the session's frames. The
/// peer's agent has the same value for it, so the two ends can find out whether they are on one
/// connection; it is compared for equality and nothing else. `generation` orders this agent's
/// sessions with the peer: a later session has a greater one.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MediaBinding {
    /// None for a connection made by a peer or protocol version that names none.
    pub peer_connection: Option<String>,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub generation: u64,
}

/// A media session could not be opened. Carries why, because "call failed" with
/// no reason is the least actionable thing a user can be told.
#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MediaSessionFailed {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    pub message: String,
    /// The refusal a window has its own words for; none when `message` is all there is.
    #[serde(default)]
    pub refusal: Option<MediaRefusal>,
    pub request_id: Option<Uuid>,
}

/// Why no media session with a peer can open yet.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum MediaRefusal {
    /// The two are still looking for a path between them. Ask again: it opens once there is one,
    /// or is refused with the reason there is none.
    PathPending,
    /// The peer's installed agent predates direct connections with a browser.
    PeerAgentOutdated,
    /// The peer's open page predates direct connections with an installed agent.
    PeerPageOutdated,
    /// Another window attached to this session holds the media session with this peer, and is
    /// still there. Asking again does not help: the call is in that window until it ends it, or
    /// this one takes it over (`MediaOpen::take_over`).
    OwnedByAnotherWindow,
}

/// Why a media session was closed with no `MediaClose` from the window told.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum MediaCloseReason {
    /// Another window attached to this session took the call over.
    MovedToAnotherWindow,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MediaSessionClosed {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    /// Set when the window did not ask for the close.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub reason: Option<MediaCloseReason>,
    /// The session that closed, when the agent says.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub binding: Option<MediaBinding>,
    pub request_id: Option<Uuid>,
}

/// One decoded-ready media frame, reassembled and released in order.
#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MediaFrameNotification {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    pub track: u8,
    pub kind: u8,
    pub sequence: u32,
    pub timestamp: u32,
    pub flags: u8,
    #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
    #[debug(with = bytes_debug_fmt)]
    #[serde(with = "crate::wire_bytes")]
    pub payload: Vec<u8>,
    /// Always None: frames are unsolicited, and like MessageNotification they are
    /// routed to the right tab by `cid`, never by the request that started the
    /// call. The field exists because every response variant carries one.
    pub request_id: Option<Uuid>,
}

/// The link to a peer did not keep up and video of one track was dropped before it was sent.
///
/// Only said to a window whose `MediaSend` carried a [`MediaDelivery`]. Nothing more of the track
/// is sent until the window gives it a keyframe, which should be a smaller one.
#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MediaFramesDroppedNotification {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    pub track: u8,
    /// Always None; routed by `cid`, as above.
    pub request_id: Option<Uuid>,
}

/// What the link to a peer takes of the picture, as the agent measures it.
///
/// Only said to a window whose [`MediaDelivery`] takes it, once the link has been full: at once when
/// it is less than was last said, and every two seconds otherwise. A larger picture than this waits
/// at the agent and is dropped.
#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MediaRateNotification {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    /// Encoded bits, of the camera and a shared screen together.
    pub picture_bits_per_second: u32,
    /// Always None; routed by `cid`, as above.
    pub request_id: Option<Uuid>,
}

/// How one frame is to be sent.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MediaDelivery {
    /// This peer's link loses datagrams: audio is sent twice. Video never is.
    pub repeat: bool,
    /// The window takes a [`MediaRateNotification`]; one of before it says nothing here.
    #[serde(default)]
    pub takes_rate: bool,
}

/// Frames were lost and the buffer has moved past them.
///
/// Reported rather than hidden: a video decoder that has missed frames produces
/// garbage until the next keyframe, so the receiver needs this to know it should
/// ask for one instead of rendering corruption.
#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MediaGapNotification {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    pub track: u8,
    pub missing_from: u32,
    pub missing_to: u32,
    /// Always None; routed by `cid`, as above.
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DisconnectNotification {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub peer_cid: Option<u64>,
    pub request_id: Option<Uuid>,
    /// Set when the session was ended on this device only: the server could not be told (its
    /// link was down, or it did not answer), so it learns of the sign-out when the account next
    /// connects. Carries why. `None` for a sign-out the server acknowledged.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional))]
    pub ended_locally: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DisconnectFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DeregisterSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DeregisterFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
}

/// The account's records are gone from this agent's store (`RemoveLocalAccount`).
#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct RemoveLocalAccountSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct RemoveLocalAccountFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct SendFileRequestSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct SendFileRequestFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DownloadFileSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DownloadFileFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DeleteVirtualFileSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DeleteVirtualFileFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PickFileSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    /// The full path to the selected file
    #[cfg_attr(feature = "typescript", ts(type = "string"))]
    pub file_path: PathBuf,
    /// The file name (without path)
    pub file_name: String,
    /// The file size in bytes
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub file_size: u64,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PickFileFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
}

/// Source for file transfer operations.
/// Allows either a direct file path, a reference to a previously picked file,
/// or inline byte contents (for browser-selected files).
///
/// NOTE: the `Debug` below is `custom_debug::Debug` (imported at the top of
/// this module, shadowing `std`'s), written out explicitly here so it's
/// obvious the `#[debug(with = ...)]` field attribute on `ByteContents.data`
/// is supported — the std derive would not accept it.
#[derive(Serialize, Deserialize, custom_debug::Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum FileSource {
    /// Direct file path (for native apps, CLI, or after PickFile)
    Path(#[cfg_attr(feature = "typescript", ts(type = "string"))] PathBuf),
    /// Reference to a PickFile result stored in the internal service.
    /// The pick_file_request_id is the request_id from the PickFile response.
    PickFileRef { pick_file_request_id: Uuid },
    /// Inline byte contents from browser File objects.
    ///
    /// The internal service writes these to a temp file before sending.
    ///
    /// ## Operational cost (WebSocket / JSON path)
    /// Over the WebSocket transport, payloads are encoded as JSON
    /// (`serde_json::to_string`), which encodes `Vec<u8>` as a JSON array
    /// of decimal integers. Each byte typically expands to 2-4 bytes of
    /// JSON text plus separators, and the browser must construct an
    /// equivalent JS `number[]` array in memory. Plan on roughly 3-4x
    /// the raw byte length for transient memory on both sides during a
    /// single request, in addition to the materialised `Vec<u8>` itself.
    ///
    /// The TCP transport uses `bincode2` (binary framing via
    /// `SerializingCodec`) and does not incur this expansion - a `Vec<u8>`
    /// is encoded as length-prefix plus raw bytes (~1:1).
    ///
    /// ## Size cap
    /// The handler caps `data.len()` at 16 MiB. This is the practical
    /// ceiling for the WebSocket/JSON path, where the ~3-4x expansion
    /// approaches the WS frame limit. TCP can in principle accept
    /// larger payloads (the bincode2-framed `LengthDelimitedCodec` cap
    /// is 64 MiB), but the cap is applied uniformly so behaviour does
    /// not depend on which transport happens to be in use. The
    /// browser-side workspace UI applies a much stricter cap (a few MiB)
    /// before invoking this path. Larger uploads should go through the
    /// native `PickFile` flow, which streams from disk and bypasses both
    /// the memory blow-up and the JSON-encoding cost.
    ByteContents {
        file_name: String,
        /// Raw payload bytes of the file.
        // Rust-only (NOT exported by ts-rs — plain `//` comments are
        // skipped by ts-rs but the triple-slash `///` block above is
        // emitted into the generated FileSource.ts as JSDoc): the
        // `bytes_debug_fmt` formatter on the `#[debug]` attribute
        // prevents the full payload from landing in `{:?}` log
        // output — without it a single Debug render of
        // `FileSource::ByteContents` could dump hundreds of MiB into
        // the log. See `bytes_debug_fmt` earlier in this file.
        #[debug(with = bytes_debug_fmt)]
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        #[serde(with = "crate::wire_bytes")]
        data: Vec<u8>,
    },
    /// A browser file this session staged on the agent with `StageUploadChunk`,
    /// complete. The staged copy is removed when the transfer ends.
    StagedUpload { upload_id: Uuid },
}

/// One chunk of a browser file being staged on the agent, so a file of any size
/// up to the staging ceiling can be sent without being held whole in one frame.
/// Chunks arrive in order (`offset` equals what the agent has received) and the
/// browser sends the next only after this one is acknowledged: that wait is the
/// backpressure.
#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct StageUploadChunkSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub upload_id: Uuid,
    /// Bytes of the file the agent now holds.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub received: u64,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct StageUploadChunkFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub upload_id: Uuid,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PeerConnectSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    /// The path the connection's traffic takes at the moment it is delivered. The connection is
    /// usable at once over the server relay, so this is normally `server_relay`; a later change
    /// (a direct or TURN path attaching, or being lost) arrives as a
    /// [`PeerPathChangedNotification`].
    pub path: P2pPathReport,
    /// Whether a background upgrade may still move the connection off the server relay. `false`
    /// with `server_relay` means it stays relayed.
    pub upgrading: bool,
    /// The settings the connection was established with: those the two ends agreed in their
    /// key exchange. When both dialled at once the server merges the two dials at the stronger
    /// offer, so these need not be the ones this end asked for, nor any offer this end was shown.
    #[cfg_attr(feature = "typescript", ts(type = "SessionSecuritySettings"))]
    pub session_security_settings: SessionSecuritySettings,
    /// Whether the key exchange was signed by the identity key pinned for the peer.
    pub peer_identity: PeerIdentityMark,
    pub request_id: Option<Uuid>,
}

/// The path of an established peer connection changed: a direct (or TURN) path attached, it was
/// lost and traffic fell back to the server relay, or the background upgrade gave up. Messages
/// keep flowing, in order, across every change. Unsolicited: route it by `cid`.
#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PeerPathChangedNotification {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    pub path: P2pPathReport,
    /// Whether a background upgrade may still move the connection off the server relay.
    pub upgrading: bool,
    /// Always `None`: path changes are not answers to a request.
    pub request_id: Option<Uuid>,
    /// On a `turn` path, whether each peer relays through its own allocation, so every packet
    /// crosses two relays. Absent (false) from an older agent.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(as = "Option<bool>", optional))]
    pub relayed_both: bool,
    /// On a `turn` path, the relay this end allocated on, when it knows it: absent when the peer
    /// allocated (this end then sends to the peer's relay without learning its name), when the
    /// relay's entry named none, and from an older agent.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub relay: Option<RelayReport>,
    /// The path's smoothed round-trip time in milliseconds, when one was measured.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub rtt_ms: Option<u32>,
    /// On a `peer_relay` path, the workspace member (by CID) forwarding it; the app names them.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null", optional))]
    pub via: Option<u64>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PeerConnectFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PeerConnectAcceptSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    /// Which answer was delivered: `true` accepted the connection, `false`
    /// refused it.
    ///
    /// Without this the name is the whole message, and it says "success" for
    /// both — accurate about delivery, silent about the outcome. A receiver
    /// could not tell "they accepted" from "your refusal was sent".
    ///
    /// `PeerRegisterRespond` had exactly that shape and it was a live defect:
    /// declining a registration ran the frontend's acceptance path, marked the
    /// declined peer registered, and had auto-connect open a connection to the
    /// person just refused.
    pub accept: bool,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PeerConnectAcceptFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PeerDisconnectSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PeerDisconnectFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PeerConnectNotification {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "SessionSecuritySettings"))]
    pub session_security_settings: SessionSecuritySettings,
    #[cfg_attr(feature = "typescript", ts(type = "UdpMode"))]
    pub udp_mode: UdpMode,
    pub request_id: Option<Uuid>,
    /// The agent answers this offer itself -- accepts, declines, or leaves it
    /// unanswered by the UI's own rules -- so no window may answer it. Set for an
    /// account the agent hosts, which is reachable with no window open.
    pub answered_by_agent: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PeerRegisterNotification {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    pub peer_username: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PeerRegisterSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    pub peer_username: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PeerRegisterFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct LocalDBGetKVSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub peer_cid: Option<u64>,
    pub key: String,
    #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
    #[debug(with = bytes_debug_fmt)]
    #[serde(with = "crate::wire_bytes")]
    pub value: Vec<u8>,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct LocalDBGetKVFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub peer_cid: Option<u64>,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct LocalDBSetKVSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub peer_cid: Option<u64>,
    pub key: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct LocalDBSetKVFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub peer_cid: Option<u64>,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct LocalDBDeleteKVSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub peer_cid: Option<u64>,
    pub key: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct LocalDBDeleteKVFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub peer_cid: Option<u64>,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct LocalDBGetAllKVSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub peer_cid: Option<u64>,
    #[cfg_attr(feature = "typescript", ts(type = "Record<string, Uint8Array>"))]
    #[debug(with = map_debug_fmt)]
    #[serde(with = "crate::wire_bytes::map")]
    pub map: HashMap<String, Vec<u8>>,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct LocalDBGetAllKVFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub peer_cid: Option<u64>,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct LocalDBClearAllKVSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub peer_cid: Option<u64>,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PeerInformation {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub online_status: bool,
    pub name: Option<String>,
    pub username: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct ListAllPeersResponse {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "Record<string, PeerInformation>"))]
    pub peer_information: HashMap<u64, PeerInformation>,
    pub request_id: Option<Uuid>,
}

/// A typed reason a peer-list request (`ListAllPeers`, `ListRegisteredPeers`) failed.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum PeerListFailureReason {
    /// The session is in the agent but its server link is being re-established.
    Reconnecting,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct ListAllPeersFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
    /// Why, when the UI can act on it: `Reconnecting` means the agent is bringing the session
    /// back and will answer once it is up, so the poll should pause rather than report an
    /// error. Absent for every other failure.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub reason: Option<PeerListFailureReason>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct ListRegisteredPeersFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
    /// Why, when the UI can act on it: `Reconnecting` means the agent is bringing the session
    /// back and will answer once it is up, so the poll should pause rather than report an
    /// error. Absent for every other failure.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub reason: Option<PeerListFailureReason>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct ListRegisteredPeersResponse {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "Record<string, PeerInformation>"))]
    pub peers: HashMap<u64, PeerInformation>,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct LocalDBClearAllKVFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub peer_cid: Option<u64>,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct GetSessionsResponse {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub sessions: Vec<SessionInformation>,
    /// Accounts whose sessions the server ended, until each signs in again.
    pub signed_out: Vec<SignedOutSession>,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct FileTransferRequestNotification {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "VirtualObjectMetadata"))]
    pub metadata: VirtualObjectMetadata,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct FileTransferStatusNotification {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "ObjectId"))]
    pub object_id: ObjectId,
    pub success: bool,
    pub response: bool,
    pub message: Option<String>,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct FileTransferTickNotification {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub peer_cid: Option<u64>,
    #[cfg_attr(feature = "typescript", ts(type = "ObjectTransferStatus"))]
    pub status: ObjectTransferStatus,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone, IsError, IsNotification, RequestId, Cid)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum InternalServiceResponse {
    ConnectSuccess(ConnectSuccess),
    ConnectFailure(ConnectFailure),
    SessionAlreadyActive(SessionAlreadyActive),
    RegisterSuccess(RegisterSuccess),
    RegisterFailure(RegisterFailure),
    ServiceConnectionAccepted(ServiceConnectionAccepted),
    MessageSendSuccess(MessageSendSuccess),
    MessageSendFailure(MessageSendFailure),
    MessageNotification(MessageNotification),
    MediaSessionOpened(MediaSessionOpened),
    MediaSessionFailed(MediaSessionFailed),
    MediaSessionClosed(MediaSessionClosed),
    MediaFrameNotification(MediaFrameNotification),
    MediaGapNotification(MediaGapNotification),
    MediaFramesDroppedNotification(MediaFramesDroppedNotification),
    MediaRateNotification(MediaRateNotification),
    DisconnectNotification(DisconnectNotification),
    DisconnectFailure(DisconnectFailure),
    DeregisterSuccess(DeregisterSuccess),
    DeregisterFailure(DeregisterFailure),
    SendFileRequestSuccess(SendFileRequestSuccess),
    SendFileRequestFailure(SendFileRequestFailure),
    StageUploadChunkSuccess(StageUploadChunkSuccess),
    StageUploadChunkFailure(StageUploadChunkFailure),
    ReadPulledFileChunkSuccess(ReadPulledFileChunkSuccess),
    ReadPulledFileChunkFailure(ReadPulledFileChunkFailure),
    ReceivedFileActionSuccess(ReceivedFileActionSuccess),
    ReceivedFileActionFailure(ReceivedFileActionFailure),
    FileTransferRequestNotification(FileTransferRequestNotification),
    FileTransferStatusNotification(FileTransferStatusNotification),
    FileTransferTickNotification(FileTransferTickNotification),
    DownloadFileSuccess(DownloadFileSuccess),
    DownloadFileFailure(DownloadFileFailure),
    DeleteVirtualFileSuccess(DeleteVirtualFileSuccess),
    DeleteVirtualFileFailure(DeleteVirtualFileFailure),
    PickFileSuccess(PickFileSuccess),
    PickFileFailure(PickFileFailure),
    PeerConnectSuccess(PeerConnectSuccess),
    PeerConnectFailure(PeerConnectFailure),
    PeerPathChangedNotification(PeerPathChangedNotification),
    PeerConnectAcceptSuccess(PeerConnectAcceptSuccess),
    PeerConnectAcceptFailure(PeerConnectAcceptFailure),
    PeerConnectNotification(PeerConnectNotification),
    PeerRegisterNotification(PeerRegisterNotification),
    PeerDisconnectSuccess(PeerDisconnectSuccess),
    PeerDisconnectFailure(PeerDisconnectFailure),
    PeerRegisterSuccess(PeerRegisterSuccess),
    PeerRegisterFailure(PeerRegisterFailure),
    GroupChannelCreateSuccess(GroupChannelCreateSuccess),
    GroupChannelCreateFailure(GroupChannelCreateFailure),
    GroupBroadcastHandleFailure(GroupBroadcastHandleFailure),
    GroupCreateSuccess(GroupCreateSuccess),
    GroupCreateFailure(GroupCreateFailure),
    GroupLeaveSuccess(GroupLeaveSuccess),
    GroupLeaveFailure(GroupLeaveFailure),
    GroupLeaveNotification(GroupLeaveNotification),
    GroupEndSuccess(GroupEndSuccess),
    GroupEndFailure(GroupEndFailure),
    GroupEndNotification(GroupEndNotification),
    GroupMessageNotification(GroupMessageNotification),
    GroupMessageDroppedNotification(GroupMessageDroppedNotification),
    GroupMessageRefusedNotification(GroupMessageRefusedNotification),
    GroupMessageResponse(GroupMessageResponse),
    GroupOwnershipTransferredNotification(GroupOwnershipTransferredNotification),
    GroupRestoredNotification(GroupRestoredNotification),
    GroupMessageSuccess(GroupMessageSuccess),
    GroupMessageFailure(GroupMessageFailure),
    GroupInviteNotification(GroupInviteNotification),
    GroupInviteSuccess(GroupInviteSuccess),
    GroupInviteFailure(GroupInviteFailure),
    GroupRespondRequestSuccess(GroupRespondRequestSuccess),
    GroupRespondRequestFailure(GroupRespondRequestFailure),
    GroupMembershipResponse(GroupMembershipResponse),
    GroupRequestJoinPendingNotification(GroupRequestJoinPendingNotification),
    GroupDisconnectNotification(GroupDisconnectNotification),
    GroupKickSuccess(GroupKickSuccess),
    GroupKickFailure(GroupKickFailure),
    GroupListGroupsSuccess(GroupListGroupsSuccess),
    GroupListGroupsFailure(GroupListGroupsFailure),
    GroupListGroupsResponse(GroupListGroupsResponse),
    GroupListJoinedSuccess(GroupListJoinedSuccess),
    GroupListJoinedFailure(GroupListJoinedFailure),
    GroupJoinRequestNotification(GroupJoinRequestNotification),
    GroupRequestJoinAcceptResponse(GroupRequestJoinAcceptResponse),
    GroupRequestJoinDeclineResponse(GroupRequestJoinDeclineResponse),
    GroupRequestJoinSuccess(GroupRequestJoinSuccess),
    GroupRequestJoinFailure(GroupRequestJoinFailure),
    GroupMemberStateChangeNotification(GroupMemberStateChangeNotification),
    LocalDBGetKVSuccess(LocalDBGetKVSuccess),
    LocalDBGetKVFailure(LocalDBGetKVFailure),
    LocalDBSetKVSuccess(LocalDBSetKVSuccess),
    LocalDBSetKVFailure(LocalDBSetKVFailure),
    LocalDBDeleteKVSuccess(LocalDBDeleteKVSuccess),
    LocalDBDeleteKVFailure(LocalDBDeleteKVFailure),
    LocalDBGetAllKVSuccess(LocalDBGetAllKVSuccess),
    LocalDBGetAllKVFailure(LocalDBGetAllKVFailure),
    LocalDBClearAllKVSuccess(LocalDBClearAllKVSuccess),
    LocalDBClearAllKVFailure(LocalDBClearAllKVFailure),
    GetSessionsResponse(GetSessionsResponse),
    GetAccountInformationResponse(Accounts),
    ListAllPeersResponse(ListAllPeersResponse),
    ListAllPeersFailure(ListAllPeersFailure),
    ListRegisteredPeersResponse(ListRegisteredPeersResponse),
    ListRegisteredPeersFailure(ListRegisteredPeersFailure),
    ConnectionManagementSuccess(ConnectionManagementSuccess),
    ConnectionManagementFailure(ConnectionManagementFailure),
    ServerConnectionLost(ServerConnectionLost),
    ServerReconnected(ServerReconnected),
    ServerReconnectFailed(ServerReconnectFailed),
    ResumeCredentialExpired(ResumeCredentialExpired),
    SessionAttached(SessionAttached),
    SessionRoleNotification(SessionRoleNotification),
    AgentCapabilities(AgentCapabilities),
    SupervisorNotification(SupervisorNotification),
    SendReliableAccepted(SendReliableAccepted),
    ConversationEvent(Box<ConversationEvent>),
    ConversationUpdated(Box<ConversationUpdated>),
    ConversationFailure(ConversationFailure),
    ConversationListResponse(Box<ConversationListResponse>),
    ConversationPageResponse(Box<ConversationPageResponse>),
    AccountPreferencesResponse(Box<AccountPreferencesResponse>),
    NativeNotice(Box<NativeNotice>),
    NoticeRows(NoticeRows),
    NoticeFailure(NoticeFailure),
    NoticeNetworkUsage(NetworkUsage),
    /// The answer to `NoticeVpn` and `NoticeSetVpn`.
    NoticeVpn(TrayVpn),
    NoticesHeardNotification(NoticesHeardNotification),
    UpdateAvailable(UpdateAvailable),
    UpdateStatus(UpdateStatus),
    UpdateInstall(UpdateInstall),
    SecurityKeyChallengeNotification(SecurityKeyChallengeNotification),
    SecurityKeyAnswerSuccess(SecurityKeyAnswerSuccess),
    SecurityKeyAnswerFailure(SecurityKeyAnswerFailure),
    SignInManagementSuccess(SignInManagementSuccess),
    SignInManagementFailure(SignInManagementFailure),
    AppFetchResponse(AppFetchResponse),
    AppFetchFailure(AppFetchFailure),
    AppFetchStreamHead(AppFetchStreamHead),
    AppFetchStreamChunk(AppFetchStreamChunk),
    AppFetchStreamEnd(AppFetchStreamEnd),
    AppNetUsage(AppNetUsage),
    LinkPreviewResponse(LinkPreviewResponse),
    LinkPreviewFailure(LinkPreviewFailure),
    TurnTestResponse(TurnTestResponse),
    TurnTestFailure(TurnTestFailure),
    OperatorStatsResponse(OperatorStatsResponse),
    OperatorStatsFailure(OperatorStatsFailure),
    AppKvResponse(AppKvResponse),
    AppKvFailure(AppKvFailure),
    AppsAgentSettings(AppsAgentSettings),
    AppsAgentSettingsFailure(AppsAgentSettingsFailure),
    VolunteerSettings(VolunteerSettingsInfo),
    VolunteerSettingsFailure(VolunteerSettingsFailure),
    VolunteerTunnelNotification(VolunteerTunnelNotification),
    /// The answer to `GetVpnSettings` and `SetVpnSettings`.
    VpnSettings(VpnView),
    VpnSettingsFailure(VpnFailure),
    /// The tunnel changed: the same view, `request_id` `None`, routed by `cid`.
    VpnNotification(VpnView),
    /// The answer to `GetVpnOffer` and `SetVpnOffer`.
    VpnOffer(VpnOfferView),
    VpnOfferFailure(VpnOfferFailure),
    /// Lending changed: the same view, `request_id` `None`, routed by `cid`.
    VpnOfferNotification(VpnOfferView),
    /// The answer to `GetVpnBlock` and `EndVpnBlock`.
    VpnBlock(VpnBlock),
    VpnBlockFailure(VpnBlockFailure),
    AppNoticeAccepted(AppNoticeAccepted),
    AppNoticeFailure(AppNoticeFailure),
    AppNoticeNotification(Box<AppNoticeNotification>),
    IhttpSendAccepted(IhttpSendAccepted),
    IhttpSendFailure(IhttpSendFailure),
    IhttpFrameNotification(IhttpFrameNotification),
    AppSessionState(AppSessionState),
    AppSessionMessage(AppSessionMessage),
    AppSessionFailure(AppSessionFailure),
    IdentitySuccess(IdentitySuccess),
    IdentityFailure(IdentityFailure),
    ServerDiscoverySuccess(ServerDiscoverySuccess),
    ServerDiscoveryFailure(ServerDiscoveryFailure),
    /// A session's server failed the post-connect identity challenge; it was disconnected.
    ServerIdentityMismatchNotification(ServerIdentityMismatch),
    /// Results from a batched request, in the same order as input commands
    BatchedResponse(BatchedResponseData),
    PeerIdentity(PeerIdentityInfo),
    /// A peer signed with an identity key other than its pinned one; its exchanges are refused
    /// until the person accepts the key.
    PeerIdentityKeyChangedNotification(PeerIdentityKeyChanged),
    PeerIdentityKeyAccepted(PeerIdentityKeyAccepted),
    PeerIdentityFailure(PeerIdentityFailure),
    RecoverAccountSuccess(RecoverAccountSuccess),
    RecoverAccountFailure(RecoverAccountFailure),
    DeviceStanding(DeviceStandingInfo),
    AccountDevices(AccountDevicesInfo),
    AccountDeviceRevoked(AccountDeviceRevoked),
    AccountDeviceWithdrawn(AccountDeviceWithdrawn),
    AccountDevicesFailure(AccountDevicesFailure),
    DeviceCertificate(DeviceCertificateInfo),
    DeviceJoinOffer(DeviceJoinOffer),
    DeviceJoinShortCode(DeviceJoinShortCode),
    DeviceJoinConfirmed(DeviceJoinConfirmed),
    DeviceJoined(DeviceJoined),
    DeviceApproveShortCode(DeviceApproveShortCode),
    DeviceApproveGrant(DeviceApproveGrant),
    DeviceHandedOver(DeviceHandedOver),
    DevicePairingFailure(DevicePairingFailure),
    MailboxSent(MailboxSent),
    MailboxTaken(MailboxTaken),
    MailboxCommitted(MailboxCommitted),
    MailboxState(MailboxState),
    MailboxFailure(MailboxFailure),
    AccountRecordsExported(Box<AccountRecordsExported>),
    AccountRecordsImported(AccountRecordsImported),
    WriterLeaseState(WriterLeaseState),
    RecordCopies(RecordCopies),
    RecoveryRoot(RecoveryRoot),
    HandoverFailure(HandoverFailure),
    HeldFileTransfersSuccess(HeldFileTransfersSuccess),
    HeldFileTransfersFailure(HeldFileTransfersFailure),
    KeptFiles(KeptFiles),
    KeptMessages(KeptMessages),
    RemoveLocalAccountSuccess(RemoveLocalAccountSuccess),
    RemoveLocalAccountFailure(RemoveLocalAccountFailure),
    // Appended, not inserted: bincode2 (the TCP codec) numbers variants by position.
    NetworkTopologyNotification(NetworkTopologyNotification),
    GetNetworkTopologySuccess(GetNetworkTopologySuccess),
    GetNetworkTopologyFailure(GetNetworkTopologyFailure),
    PathSelectionNotification(PathSelectionNotification),
    PinPathSuccess(PinPathSuccess),
    PinPathFailure(PinPathFailure),
    UnpinPathSuccess(UnpinPathSuccess),
    UnpinPathFailure(UnpinPathFailure),
    ContactsRemovedNotification(ContactsRemovedNotification),
    AccountProof(AccountProof),
    MachineStatsResponse(MachineStatsResponse),
    MachineStatsFailure(MachineStatsFailure),
}

#[derive(Serialize, Deserialize, Debug, Clone, RequestId)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum InternalServiceRequest {
    Connect {
        request_id: Uuid,
        username: String,
        /// The server the account is on, as the user typed it or as the agent reported it
        /// (`host[:port]` or a `ws(s)://` URL). Required: the agent signs in only the account
        /// with this username on THIS server, and refuses (`AccountOnAnotherServer`) rather
        /// than dial whichever server a same-named account happens to be registered to.
        server_address: String,
        /// Absent for a `KeyOnly` account and for a recovery-phrase sign-in.
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array | null"))]
        password: Option<SecBuffer>,
        /// Whether this window can answer a `SecurityKeyChallengeNotification`.
        security_key: bool,
        /// The account's 24-word recovery phrase as typed (any case and spacing). It signs in to
        /// the recovery console: a session that may only manage how the account signs in. The
        /// agent binds it to the account's server (`kernel/recovery_domain.rs`).
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array | null", optional))]
        recovery_phrase: Option<SecBuffer>,
        /// A Turnstile token for a server that checks fresh sign-ins (Turnstile action
        /// `sign-in`). Never logged.
        #[serde(default)]
        #[debug(with = secret_debug_fmt)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        admission_token: Option<String>,
        /// How long, in seconds, this device should stay signed in across dropped links
        /// without the account's factors (a resume credential). The server grants no more
        /// than its own maximum. Absent asks for none: the agent has no lifetime of its own.
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        resume_lifetime_s: Option<u32>,
        #[cfg_attr(feature = "typescript", ts(type = "ConnectMode"))]
        connect_mode: ConnectMode,
        #[cfg_attr(feature = "typescript", ts(type = "UdpMode"))]
        udp_mode: UdpMode,
        #[cfg_attr(
            feature = "typescript",
            ts(type = "{ secs: number; nanos: number } | null")
        )]
        keep_alive_timeout: Option<Duration>,
        #[cfg_attr(feature = "typescript", ts(type = "SessionSecuritySettings"))]
        session_security_settings: SessionSecuritySettings,
        #[cfg_attr(feature = "typescript", ts(type = "PreSharedKey | null"))]
        server_password: Option<PreSharedKey>,
    },
    Register {
        request_id: Uuid,
        /// `host:port`, resolved by the AGENT rather than by the browser.
        ///
        /// This was a `SocketAddr`, so the page had to resolve a hostname
        /// before it could register -- and it did so with a DNS-over-HTTPS
        /// fetch to `https://dns.google/resolve`. A hosted UI's own
        /// Content-Security-Policy refuses that connection, so every hostname
        /// address failed with a 30-second timeout while a raw IP worked; and
        /// where it did not fail it told Google which server each user was
        /// joining.
        ///
        /// The agent has a resolver and no CSP.
        ///
        /// Compatibility is NOT symmetric, and the first version of this
        /// comment claimed it was. Serde renders a `SocketAddr` as exactly this
        /// string, so an IP:port sent by either side parses on either side --
        /// but a client still typed `SocketAddr` cannot DESERIALIZE a hostname,
        /// which is the only case this change exists for. A browser holding a
        /// WASM build from before it refuses `citadel.avarok.net:12400` with
        /// `Deserialization error: invalid socket address syntax`, in the
        /// browser, before the request is ever sent -- so the agent logs
        /// nothing and the user waits out the 30s registration timeout.
        ///
        /// The UI bundle and its WASM client therefore ship together. That is
        /// already true of every build the pipeline produces; it is written
        /// down because the failure names neither the cause nor the component.
        #[cfg_attr(feature = "typescript", ts(type = "string"))]
        server_addr: String,
        full_name: String,
        username: String,
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        proposed_password: SecBuffer,
        connect_after_register: bool,
        #[cfg_attr(feature = "typescript", ts(type = "SessionSecuritySettings"))]
        session_security_settings: SessionSecuritySettings,
        #[cfg_attr(feature = "typescript", ts(type = "PreSharedKey | null"))]
        server_password: Option<PreSharedKey>,
        /// A Turnstile token for a server that checks fresh registrations (Turnstile action
        /// `register`). It admits the registration only: Turnstile tokens are single-use, so with
        /// `connect_after_register` against such a server the connect is refused with
        /// `admission_required` and the window signs in with a fresh token. Never logged.
        #[serde(default)]
        #[debug(with = secret_debug_fmt)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        admission_token: Option<String>,
        /// As `Connect::resume_lifetime_s`, for the sign-in this request ends in.
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        resume_lifetime_s: Option<u32>,
    },
    /// Whether this agent holds an identity, and whether it is unlocked.
    IdentityStatus {
        request_id: Uuid,
    },
    /// Draw a new identity seed, seal it under `unlock_password`, and hold it unlocked.
    IdentityCreate {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        unlock_password: SecBuffer,
    },
    IdentityUnlock {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        unlock_password: SecBuffer,
        /// The caller's own account whose app sessions this identity is for from now on
        /// (`app_session_reason::IDENTITY_NOT_LINKED`). An account registered with an
        /// identity keeps that one. An agent before 0.15.44 ignores it.
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        for_account: Option<u64>,
    },
    /// Forget the unsealed identity now (it is also forgotten after the configured idle time).
    IdentityLock {
        request_id: Uuid,
    },
    /// The recovery phrase, for a request that proves the unlock password again.
    IdentityExport {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        unlock_password: SecBuffer,
    },
    /// Sign a "Sign in with Citadel" attempt with the identity key (contracts
    /// `sign-in-with-citadel.md` §1a, §8; `identity-api.md` §7a). The signed `origin` is the
    /// `Origin` this connection's handshake carried, never a value of this request; a
    /// connection without one is refused `NoBrowserOrigin`. `unlock_password` is re-proven
    /// for every signature, and the lock state is left as it was. `issuer` and `aud` are 1 to
    /// 255 bytes, `nonce` and `challenge` exactly 32, else `BadField`.
    IdentitySignChallenge {
        request_id: Uuid,
        /// The issuer's canonical domain (`work.avarok.net`).
        issuer: String,
        /// The client the person is consenting to (`sw-mcp`).
        aud: String,
        /// The issuer's attempt nonce.
        #[debug(with = bytes_debug_fmt)]
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        #[serde(with = "crate::wire_bytes")]
        nonce: Vec<u8>,
        /// `SHA3-256(verifier)` from the sign-in link.
        #[debug(with = bytes_debug_fmt)]
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        #[serde(with = "crate::wire_bytes")]
        challenge: Vec<u8>,
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        unlock_password: SecBuffer,
    },
    /// Recreate an identity from its 24-word phrase (space separated) and seal it under
    /// `unlock_password`. Refused while this agent holds an identity.
    IdentityImport {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        phrase: SecBuffer,
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        unlock_password: SecBuffer,
    },
    /// The identity's signed binding to account `cid`'s username on its pinned domain.
    IdentityBinding {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// Fetch and verify `https://<server_addr>/.well-known/citadel`, changing nothing.
    ServerDiscovery {
        request_id: Uuid,
        server_addr: String,
    },
    /// Register `handle@<canonical domain>` with the unlocked identity's derived password,
    /// pin the server, then connect and challenge it (`server-identity-challenge.md` §3).
    RegisterIdentity {
        request_id: Uuid,
        /// What the person typed: a domain, `host:port`, or a URL.
        server_addr: String,
        handle: String,
        full_name: String,
        discovery: IdentityDiscovery,
        #[cfg_attr(feature = "typescript", ts(type = "SessionSecuritySettings"))]
        session_security_settings: SessionSecuritySettings,
        #[cfg_attr(feature = "typescript", ts(type = "PreSharedKey | null"))]
        server_password: Option<PreSharedKey>,
        #[serde(default)]
        #[debug(with = secret_debug_fmt)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        admission_token: Option<String>,
        /// As `Connect::resume_lifetime_s`, for the sign-in this request ends in.
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        resume_lifetime_s: Option<u32>,
    },
    /// Sign account `cid` in by its pinned username and domain (never recomputed) with the
    /// derived password, then challenge the server; a mismatch disconnects it.
    ConnectIdentity {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "SessionSecuritySettings"))]
        session_security_settings: SessionSecuritySettings,
        #[cfg_attr(feature = "typescript", ts(type = "PreSharedKey | null"))]
        server_password: Option<PreSharedKey>,
        /// As `Connect::resume_lifetime_s`, for the sign-in this request ends in.
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        resume_lifetime_s: Option<u32>,
    },
    Message {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        // Length only, like the inbound counterpart. This is the SAME material
        // -- the user's decrypted message body -- and it was printing its first
        // and last five bytes, which for a chat line is its opening word. The
        // response side already learned this; the request side had not, which
        // is how the original leak happened.
        #[debug(with = plaintext_debug_fmt)]
        #[serde(with = "crate::wire_bytes")]
        message: Vec<u8>,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        peer_cid: Option<u64>,
        #[cfg_attr(feature = "typescript", ts(type = "SecurityLevel"))]
        security_level: SecurityLevel,
    },
    Disconnect {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },

    /// Open a media (audio/video) session with an already-connected peer.
    ///
    /// Media rides the session's UDP channel, NOT the reliable peer channel the
    /// messages above use. Two reasons: a call must not queue behind chat, and
    /// on a reliable ordered channel congestion turns into unbounded latency
    /// rather than loss, which is far worse for a call than a dropped frame.
    ///
    /// Requires the peer connection to have been established with UdpMode
    /// Enabled; the response reports failure if no UDP channel arrives.
    MediaOpen {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        /// The window's current TURN relay servers. A relay's credentials outlive a connection's
        /// key exchange by an hour at most, so a call long after it would otherwise look for a
        /// path with none; these replace them for the path attempts the call waits on.
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        turn: Option<PeerTurnConfig>,
        /// Take the session from another window of this session that holds it. Sent by the
        /// window in which the person placed or answered the call; without it, an open that
        /// finds the session held by another window still attached is refused
        /// (`MediaRefusal::OwnedByAnotherWindow`).
        #[serde(default)]
        take_over: bool,
        /// The call this session is for, as the windows name it. Logged, never interpreted.
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        call_id: Option<String>,
    },

    /// Send one encoded media frame to a peer.
    ///
    /// The payload is opaque: encoding and decoding happen in the browser via
    /// WebCodecs, because that is the only path to hardware acceleration and
    /// this crate's WASM build has neither threads nor SIMD. The service only
    /// fragments, orders and transports.
    MediaSend {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        /// Which stream within the call: audio, main video, or thumbnail video.
        track: u8,
        /// 0 = audio, 1 = video. Mirrors citadel_media's TrackKind.
        kind: u8,
        /// Capture time in the track's clock rate, used for A/V sync.
        timestamp: u32,
        /// Bit 0 = keyframe, bit 1 = discardable under congestion.
        flags: u8,
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        #[debug(with = bytes_debug_fmt)]
        #[serde(with = "crate::wire_bytes")]
        payload: Vec<u8>,
        /// None from a window that cannot be told of dropped frames: its receiver is left to
        /// notice that some are missing, and to ask for a keyframe.
        #[serde(default)]
        delivery: Option<MediaDelivery>,
    },

    /// Tear down a media session, releasing the UDP channel and its pump task.
    MediaClose {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
    },
    /// Deregister from the server - permanently removes the account
    Deregister {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    SendFile {
        request_id: Uuid,
        /// File source - either a direct path or a reference to a PickFile result.
        /// Use FileSource::Path for direct file paths, or FileSource::PickFileRef
        /// to reference a previously picked file via its request_id.
        source: FileSource,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        peer_cid: Option<u64>,
        chunk_size: Option<usize>,
        #[cfg_attr(feature = "typescript", ts(type = "TransferType"))]
        transfer_type: TransferType,
    },
    /// See `StageUploadChunkSuccess`.
    StageUploadChunk {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        upload_id: Uuid,
        file_name: String,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        total_size: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        offset: u64,
        #[debug(with = bytes_debug_fmt)]
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        #[serde(with = "crate::wire_bytes")]
        data: Vec<u8>,
    },
    /// See `ReadPulledFileChunkSuccess`. Names a file this session pulled with
    /// `DownloadFile` by the same `peer_cid` and `virtual_directory`; reads go
    /// in order from `offset` 0, at most `max_len` bytes each.
    ReadPulledFileChunk {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        peer_cid: Option<u64>,
        #[cfg_attr(feature = "typescript", ts(type = "string"))]
        virtual_directory: PathBuf,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        offset: u64,
        max_len: u32,
        /// The transfer that brought a received file, as its offer named it: what is at the path
        /// is refused if another transfer brought it. Absent for a RE-VFS pull, and from a page
        /// that does not know it.
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(type = "ObjectId | null", optional))]
        object_id: Option<ObjectId>,
    },
    /// See `ReceivedFileActionSuccess`. Opens, reveals or inspects a file this session pulled
    /// or received, named by `peer_cid` and the saved path the agent reported. The path is
    /// only a key: what is opened is the agent's own record of it.
    ReceivedFileAction {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        peer_cid: Option<u64>,
        #[cfg_attr(feature = "typescript", ts(type = "string"))]
        virtual_directory: PathBuf,
        action: ReceivedFileActionKind,
        /// The transfer that brought a received file, as its offer named it: what is at the path
        /// is refused if another transfer brought it. Absent for a RE-VFS pull, and from a page
        /// that does not know it.
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(type = "ObjectId | null", optional))]
        object_id: Option<ObjectId>,
    },
    RespondFileTransfer {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "ObjectId"))]
        object_id: ObjectId,
        accept: bool,
        #[cfg_attr(feature = "typescript", ts(type = "string | null"))]
        download_location: Option<PathBuf>,
        request_id: Uuid,
    },
    DownloadFile {
        #[cfg_attr(feature = "typescript", ts(type = "string"))]
        virtual_directory: PathBuf,
        #[cfg_attr(feature = "typescript", ts(type = "SecurityLevel | null"))]
        security_level: Option<SecurityLevel>,
        delete_on_pull: bool,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        peer_cid: Option<u64>,
        request_id: Uuid,
    },
    DeleteVirtualFile {
        #[cfg_attr(feature = "typescript", ts(type = "string"))]
        virtual_directory: PathBuf,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        peer_cid: Option<u64>,
        request_id: Uuid,
    },
    /// Opens a native file picker dialog to select a file.
    /// Returns the full file path, name, and size.
    /// This runs on the native internal-service (not WASM) so it has full filesystem access.
    PickFile {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        /// Optional title for the file picker dialog
        title: Option<String>,
        /// Optional list of allowed file extensions (e.g., ["pdf", "txt"])
        #[cfg_attr(feature = "typescript", ts(type = "string[] | null"))]
        allowed_extensions: Option<Vec<String>>,
    },
    ListAllPeers {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    ListRegisteredPeers {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    PeerConnect {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "UdpMode"))]
        udp_mode: UdpMode,
        #[cfg_attr(feature = "typescript", ts(type = "SessionSecuritySettings"))]
        session_security_settings: SessionSecuritySettings,
        #[cfg_attr(feature = "typescript", ts(type = "PreSharedKey | null"))]
        peer_session_password: Option<PreSharedKey>,
        /// TURN relay servers for this attempt. Absent means no relay. Both peers must send
        /// one for the relay to be used.
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        turn: Option<PeerTurnConfig>,
    },
    PeerDisconnect {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
    },
    /// Accept an incoming P2P connection request from a peer.
    /// This is sent in response to PeerConnectNotification to complete the handshake.
    PeerConnectAccept {
        request_id: Uuid,
        /// CID of the local session accepting the connection
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        /// CID of the peer who initiated the connection
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        /// Accept (true) or decline (false) the connection
        accept: bool,
        #[cfg_attr(feature = "typescript", ts(type = "UdpMode"))]
        udp_mode: UdpMode,
        #[cfg_attr(feature = "typescript", ts(type = "SessionSecuritySettings"))]
        session_security_settings: SessionSecuritySettings,
        #[cfg_attr(feature = "typescript", ts(type = "PreSharedKey | null"))]
        peer_session_password: Option<PreSharedKey>,
        /// The accepting half of the TURN relay config: the initiator's PeerConnect carries the
        /// other. Absent means no relay. Ignored on a decline.
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        turn: Option<PeerTurnConfig>,
    },
    PeerRegister {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "SessionSecuritySettings"))]
        session_security_settings: SessionSecuritySettings,
        connect_after_register: bool,
        #[cfg_attr(feature = "typescript", ts(type = "PreSharedKey | null"))]
        peer_session_password: Option<PreSharedKey>,
    },
    /// Respond to an incoming peer registration request (accept/decline).
    /// Used when a peer sends a PeerRegister and we receive PeerRegisterNotification.
    PeerRegisterRespond {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        accept: bool,
    },
    LocalDBGetKV {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        peer_cid: Option<u64>,
        key: String,
    },
    LocalDBSetKV {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        peer_cid: Option<u64>,
        key: String,
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        #[debug(with = bytes_debug_fmt)]
        #[serde(with = "crate::wire_bytes")]
        value: Vec<u8>,
    },
    LocalDBDeleteKV {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        peer_cid: Option<u64>,
        key: String,
    },
    LocalDBGetAllKV {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        peer_cid: Option<u64>,
    },
    LocalDBClearAllKV {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        peer_cid: Option<u64>,
    },
    GetSessions {
        request_id: Uuid,
    },
    GetAccountInformation {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        cid: Option<u64>,
    },
    GroupCreate {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "UserIdentifier[] | null"))]
        initial_users_to_invite: Option<Vec<UserIdentifier>>,
    },
    /// The group one app topic rides: owner-accepted joins, no invitees (see the agent's
    /// `app_topic_group_options`). Answered with `GroupCreateSuccess`/`GroupCreateFailure`.
    GroupCreateAppTopic {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        request_id: Uuid,
        /// The install's manifest `limits.topics.max_msg_bytes`: the server refuses a larger
        /// message to the group. At most `TOPIC_MAX_MSG_BYTES_CEILING`.
        max_msg_bytes: u32,
        /// The install's manifest `limits.topics.max_msgs_per_s`, per sender. At most
        /// `TOPIC_MAX_MSGS_PER_S_CEILING`.
        max_msgs_per_s: u32,
    },
    GroupLeave {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "MessageGroupKey"))]
        group_key: MessageGroupKey,
        request_id: Uuid,
    },
    GroupEnd {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "MessageGroupKey"))]
        group_key: MessageGroupKey,
        request_id: Uuid,
    },
    GroupMessage {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        // Length only, like the inbound counterpart. This is the SAME material
        // -- the user's decrypted message body -- and it was printing its first
        // and last five bytes, which for a chat line is its opening word. The
        // response side already learned this; the request side had not, which
        // is how the original leak happened.
        #[debug(with = plaintext_debug_fmt)]
        #[serde(with = "crate::wire_bytes")]
        message: Vec<u8>,
        #[cfg_attr(feature = "typescript", ts(type = "MessageGroupKey"))]
        group_key: MessageGroupKey,
        request_id: Uuid,
    },
    GroupInvite {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "MessageGroupKey"))]
        group_key: MessageGroupKey,
        request_id: Uuid,
    },
    GroupRespondRequest {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "MessageGroupKey"))]
        group_key: MessageGroupKey,
        response: bool,
        request_id: Uuid,
        invitation: bool,
    },
    GroupKick {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "MessageGroupKey"))]
        group_key: MessageGroupKey,
        request_id: Uuid,
    },
    GroupListGroupsFor {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        peer_cid: Option<u64>,
        request_id: Uuid,
    },
    /// See [`GroupListJoinedSuccess`].
    GroupListJoined {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        request_id: Uuid,
    },
    GroupRequestJoin {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "MessageGroupKey"))]
        group_key: MessageGroupKey,
        request_id: Uuid,
    },
    ConnectionManagement {
        request_id: Uuid,
        management_command: ConfigCommand,
    },
    /// Send a chat message: the agent numbers it, stores it as pending, sends
    /// it through the account's ILM and stores the outcome.
    ConversationSend {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        #[debug(with = plaintext_debug_fmt)]
        content: String,
        message_type: MessageType,
        reply_to: Option<String>,
        mentions: Option<Vec<String>>,
        attachments: Option<Vec<Attachment>>,
        document_id: Option<String>,
        document_title: Option<String>,
        /// The card for a link in `content`, from this account's own `FetchLinkPreview`. One
        /// outside `LinkPreview::is_within_limits` is left out, and the message still goes.
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        link_preview: Option<LinkPreview>,
        #[cfg_attr(feature = "typescript", ts(type = "SecurityLevel"))]
        security_level: SecurityLevel,
    },
    /// Send a failed message again, with its original id, index and time.
    ConversationResend {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        message_id: String,
    },
    ConversationEdit {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        message_id: String,
        #[debug(with = plaintext_debug_fmt)]
        contents: String,
    },
    ConversationDelete {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        message_id: String,
    },
    ConversationReact {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        message_id: String,
        emoji: String,
        active: bool,
    },
    /// Everything the peer sent is read: statuses, unread count, and read
    /// receipts if the account sends them.
    ConversationMarkRead {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
    },
    /// File a message a window authored without sending it through the agent
    /// (a file offer, a system notice).
    ConversationRecord {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        message: Box<ConversationMessage>,
    },
    ConversationPatch {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        message_id: String,
        patch: Box<MessagePatch>,
    },
    /// Delete this account's history with the peer.
    ConversationClear {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
    },
    ConversationList {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// One page of a conversation and its metadata; `page: None` is the newest.
    ConversationPage {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        page: Option<u32>,
    },
    SetAccountPreferences {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        preferences: Box<AccountPreferences>,
    },
    GetAccountPreferences {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// Hear every signed-in account's native notices and rows (the menu-bar
    /// app). `token` is the one the app gave the agent at launch; answered
    /// with `NoticeRows`, or `NoticeFailure`.
    NoticeSubscribe {
        request_id: Uuid,
        #[debug(with = plaintext_debug_fmt)]
        token: String,
    },
    /// Mute or unmute an account's native notices, from the menu-bar app.
    NoticeSetMuted {
        request_id: Uuid,
        #[debug(with = plaintext_debug_fmt)]
        token: String,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        muted: bool,
    },
    /// What the agent has sent and received, and how many signed-in accounts volunteer, from the
    /// menu-bar app's panel; answered with `NoticeNetworkUsage`, or `NoticeFailure`.
    NoticeNetworkUsage {
        request_id: Uuid,
        #[debug(with = plaintext_debug_fmt)]
        token: String,
    },
    /// Turn Volunteer Mode on or off for every account signed in on this agent, from the menu-bar
    /// app: each account's stored choice changes as its own window would change it. Answered with
    /// `NoticeNetworkUsage`, or `NoticeFailure`.
    NoticeSetVolunteering {
        request_id: Uuid,
        #[debug(with = plaintext_debug_fmt)]
        token: String,
        enabled: bool,
    },
    /// How this computer's VPN stands, for a switch outside the page; answered with `NoticeVpn`,
    /// or `NoticeFailure`.
    NoticeVpn {
        request_id: Uuid,
        #[debug(with = plaintext_debug_fmt)]
        token: String,
    },
    /// Turn the VPN on, with the settings and the server the account has, or off: what the account
    /// chose changes as its own window would change it. Answered as `NoticeVpn` is.
    NoticeSetVpn {
        request_id: Uuid,
        #[debug(with = plaintext_debug_fmt)]
        token: String,
        enabled: bool,
    },
    /// Where the agent's updater stands; answered with `UpdateStatus`.
    UpdateGetStatus {
        request_id: Uuid,
    },
    /// Look for a newer release now; answered with `UpdateStatus` once the check is done.
    UpdateCheckNow {
        request_id: Uuid,
    },
    /// Install the downloaded, verified release now, restarting the agent: every signed-in
    /// account will have to sign in again. Answered with `UpdateStatus`.
    UpdateApply {
        request_id: Uuid,
    },
    /// "Automatically install updates while you are away"; answered with `UpdateStatus`.
    UpdateSetSettings {
        request_id: Uuid,
        auto_install: bool,
    },
    /// This account's grants to the apps it runs through this agent; answered with
    /// `AppsAgentSettings` or `AppsAgentSettingsFailure`.
    AppsGetAgentSettings {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// "Let apps reach my private network from this computer", for this account on this
    /// agent; answered as `AppsGetAgentSettings` is.
    AppsSetAgentSettings {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        private_network: bool,
    },
    /// This account's Volunteer Mode and consent on this agent; answered with
    /// `VolunteerSettings` or `VolunteerSettingsFailure`.
    GetVolunteerSettings {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// Saves and applies them at once to the session; answered as `GetVolunteerSettings` is.
    SetVolunteerSettings {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        settings: VolunteerSettings,
    },
    /// This account's VPN choices on this agent, the tunnel's state, this agent's support and the
    /// servers offered; answered with `VpnSettings` or `VpnSettingsFailure`.
    GetVpnSettings {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// Replaces the stored choices and applies them at once; answered as `GetVpnSettings` is.
    SetVpnSettings {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        settings: VpnSettings,
    },
    /// Pause, resume, agree, withdraw, acknowledge, or prepare the helper; answered as
    /// `GetVpnSettings` is.
    VpnAct {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        action: vpn::VpnAction,
    },
    /// Whether and to whom this account lends this computer's line; answered with `VpnOffer` or
    /// `VpnOfferFailure`.
    GetVpnOffer {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// Replaces that and applies it at once; answered as `GetVpnOffer` is.
    SetVpnOffer {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        offer: VpnOffer,
    },
    /// Whether the kill switch blocks this computer, for a page with no signed-in account;
    /// answered with `VpnBlock` or `VpnBlockFailure`.
    GetVpnBlock {
        request_id: Uuid,
    },
    /// Ends that block, unless an account signed in on this agent has it; answered as
    /// `GetVpnBlock` is.
    EndVpnBlock {
        request_id: Uuid,
    },
    /// Show an app's notice natively now (kernel/reminders); answered with `AppNoticeAccepted`,
    /// or `AppNoticeFailure` (`Unheard`: the page shows it itself).
    AppNoticePost {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        notice: AppNotice,
    },
    /// Replace every reminder this session holds for `app_id` with `reminders` (each with a
    /// `fire_at_ms`); the agent fires them, with no window open. Answered as `AppNoticePost` is.
    AppRemindersSync {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        app_id: String,
        reminders: Vec<AppNotice>,
    },
    /// The menu-bar app reporting how an `UpdateInstall` went: `error` is why it did not, and
    /// the agent that receives it is the one still running. Gated by the launch token.
    UpdateInstallResult {
        request_id: Uuid,
        #[debug(with = plaintext_debug_fmt)]
        token: String,
        version: String,
        error: Option<String>,
    },
    /// Send `message` to `peer_cid` through the ILM the agent hosts for `cid`.
    /// Answered with `SendReliableAccepted` once ILM has it, or `MessageSendFailure`.
    SendReliable {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        #[debug(with = plaintext_debug_fmt)]
        #[serde(with = "crate::wire_bytes")]
        message: Vec<u8>,
        #[cfg_attr(feature = "typescript", ts(type = "SecurityLevel"))]
        security_level: SecurityLevel,
        /// "json", "text", "yjs-update", "opaque", "cbor-command", or none.
        compression_hint: Option<String>,
    },
    /// The touch a `SecurityKeyChallengeNotification` asked for. Only a window the challenge
    /// was sent to may answer, and only the first valid answer counts.
    SecurityKeyAnswer {
        request_id: Uuid,
        challenge_id: Uuid,
        #[debug(with = plaintext_debug_fmt)]
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        #[serde(with = "crate::wire_bytes")]
        credential_id: Vec<u8>,
        /// The 32-byte WebAuthn PRF output. Handed to the SDK and wiped; never logged.
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        prf_output: SecBuffer,
    },
    /// The user cancelled, or the key has no PRF support: the asking request fails now
    /// instead of at the deadline.
    SecurityKeyDecline {
        request_id: Uuid,
        challenge_id: Uuid,
        reason: String,
    },
    /// List, add, rename or remove the account's sign-in factors, set its policy or replace
    /// its recovery codes (`citadel_types::auth::SignInManagementOp`). Every change is proven
    /// with `step_up`; adding a key also asks for the new key's touch.
    SignInManagement {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        op: SignInManagementOp,
        step_up: StepUp,
    },
    /// Lines of this window's console for the session's opt-in diagnostic logs; see
    /// `browser_console.rs`. Answered with nothing: a window waits on no reply.
    BrowserConsole {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        entries: Vec<BrowserConsoleEntry>,
    },
    /// Read `url`'s title and picture for the message being written: the sender's own agent
    /// asks the site, so no recipient ever does. Outbound only, https and public addresses
    /// only (kernel/link_preview). Answered with `LinkPreviewResponse` or `LinkPreviewFailure`.
    FetchLinkPreview {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[debug(with = plaintext_debug_fmt)]
        url: String,
    },
    /// "Test connection" for one of the workspace's own TURN servers: the agent asks the
    /// workspace server for its credentials (needs `ManageNetwork`), keeps them, and performs a
    /// TURN Allocate on each URL from this device. Answered with `TurnTestResponse` or
    /// `TurnTestFailure`; neither carries a host or a credential.
    TestTurnServer {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        server_id: String,
    },
    /// The owner's operator dashboard: an agent holding an operator key signs a read to the
    /// control plane and answers `OperatorStatsResponse` with what it said; any other agent
    /// answers `OperatorStatsFailure { NotAvailable }` and sends nothing (kernel/operator.rs).
    OperatorStats {
        request_id: Uuid,
        action: OperatorStatsAction,
    },
    /// An app's host egress (`net.host`), outbound from this agent only; see `apps_net.rs`.
    /// Answered with `AppFetchResponse`, or with `stream` by `AppFetchStreamHead`, chunks
    /// against credit and `AppFetchStreamEnd`; `AppFetchFailure` otherwise.
    AppFetch {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        app_id: String,
        install_id: String,
        grant: AppNetGrant,
        request: AppHttpRequest,
        stream: bool,
    },
    /// `n` more chunks for the stream `AppFetch { request_id: fetch_id, stream: true }` opened
    /// on this connection. Answered with nothing.
    AppFetchCredit {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        fetch_id: Uuid,
        n: u32,
    },
    /// End that stream now; it answers `AppFetchFailure` (`Cancelled`) under `fetch_id`.
    AppFetchCancel {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        fetch_id: Uuid,
    },
    /// What `install_id` has moved for this account; answered with `AppNetUsage`.
    GetAppNetUsage {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        install_id: String,
    },
    /// An app's `local` storage; see `apps_kv.rs`. Answered with `AppKvResponse` or
    /// `AppKvFailure`.
    AppKv {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        namespace: AppKvNamespace,
        op: AppKvOp,
    },
    /// Send one internal-HTTP frame to `peer_cid`; see `apps_ihttp.rs`. Answered with
    /// `IhttpSendAccepted` or `IhttpSendFailure`.
    IhttpSend {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        #[debug(with = plaintext_debug_fmt)]
        #[serde(with = "crate::wire_bytes")]
        frame: Vec<u8>,
    },
    /// Open, or find, this install's `citadel.session` to `server` for `acting_username`; see
    /// `app_session.rs`. Answered with `AppSessionState` or `AppSessionFailure`.
    AppSessionOpen {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        app_id: String,
        install_id: String,
        acting_username: String,
        server: String,
    },
    /// Send `body` to the server over the install's open `session`. Answered with nothing on
    /// success; `AppSessionFailure` otherwise.
    AppSessionSend {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        install_id: String,
        session: u32,
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        #[debug(with = plaintext_debug_fmt)]
        #[serde(with = "crate::wire_bytes")]
        body: Vec<u8>,
    },
    /// Close the install's `session`. Answered with `AppSessionState` (`closed`) or
    /// `AppSessionFailure`.
    AppSessionClose {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        install_id: String,
        session: u32,
    },
    /// Execute multiple requests in parallel, returning results in the same order as input.
    /// This enables single-roundtrip batch operations for efficiency.
    Batched {
        request_id: Uuid,
        /// The list of commands to execute in parallel
        commands: Vec<InternalServiceRequest>,
    },
    /// Both ends' identity fingerprints for the pair, and a changed key waiting for the
    /// person's acceptance, if any (`PeerIdentityInfo`).
    GetPeerIdentity {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
    },
    /// Pin the peer's new identity key, which `PeerIdentityKeyChangedNotification` reported:
    /// the person compared it and accepted it. `fingerprint` names the key accepted, so a key
    /// that changed again since is not accepted with it. Never sent without the person's say.
    AcceptPeerIdentityKey {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        fingerprint: String,
    },
    /// Recover `username` at `server_addr` with its recovery phrase, on a device that may hold no
    /// bundle for it, then sign in with the phrase to the recovery console. When this agent does
    /// not hold the account, the server installs this device's bundle in place of every other
    /// device's (`RecoverAccountSuccess`, sent first); when it does, nothing is revoked and only
    /// the sign-in's answer comes. Either way the last answer is `ConnectSuccess` (a recovery
    /// console session) or a failure.
    RecoverAccount {
        request_id: Uuid,
        /// As `Register::server_addr`: `host[:port]` or a `ws(s)://` URL.
        server_addr: String,
        username: String,
        /// The 24 words as typed. Never logged.
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        phrase: SecBuffer,
        /// What to call this device among the account's security events (1 to 64 characters).
        device_label: String,
        /// A Turnstile token for a server that asks for one. Never logged. A token is single-use,
        /// and the server asks for one twice (the recovery, then the phrase sign-in, both checked
        /// as action `recover`): on a device that does not hold the account it admits the
        /// recovery, and the sign-in after it goes without one; on a server that requires the
        /// check, that sign-in answers `ConnectFailure` (`AdmissionRequired`, with the challenge)
        /// under this request id after `RecoverAccountSuccess`, and the window sends
        /// `RecoverAccount` again with a fresh token. On a device that holds the account (the
        /// second send included) nothing is recovered and the token admits the sign-in.
        #[serde(default)]
        #[debug(with = secret_debug_fmt)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        admission_token: Option<String>,
        #[cfg_attr(feature = "typescript", ts(type = "SessionSecuritySettings"))]
        session_security_settings: SessionSecuritySettings,
        #[cfg_attr(feature = "typescript", ts(type = "PreSharedKey | null"))]
        server_password: Option<PreSharedKey>,
    },
    /// What this device is to the account (`DeviceStanding`).
    GetDeviceStanding {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// The devices the account's identity root approved (`AccountDevices`).
    ListAccountDevices {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// Revoke one of them (`AccountDeviceRevoked`). Only on the primary, which signs the new
    /// list; refused on any other device, and for a device the root never approved.
    RevokeAccountDevice {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        device_id_hex: String,
    },
    /// Removes this device from the account at the server (`AccountDeviceWithdrawn`): a sign-in
    /// window leaving once it is done. Never on the primary; the server takes the device from the
    /// session, so no other device can be named.
    WithdrawOwnDevice {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// This device's certificate from the identity root (`DeviceCertificateInfo`). Refused on
    /// a primary that has not certified a wake key yet, since it holds no certificate of its own.
    GetDeviceCertificate {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// Seal `body` for every device of every account in `to` and send it by the best path, or
    /// deposit it in each sleeping device's mailbox (`MailboxSent`). `ttl_ms` bounds how long
    /// an undelivered copy is worth delivering; `None` retries until acknowledged.
    MailboxSend {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "Array<bigint>"))]
        to: Vec<u64>,
        #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
        #[debug(with = plaintext_debug_fmt)]
        #[serde(with = "crate::wire_bytes")]
        body: Vec<u8>,
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        ttl_ms: Option<u64>,
    },
    /// What arrived for this device, from its mailbox and its live paths (`MailboxTaken`).
    MailboxTake {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// The items up to each position are kept: acknowledge them (`MailboxCommitted`).
    MailboxCommit {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        through: Vec<MailboxPosition>,
    },
    /// This session's messenger: its device and what waits for an ack (`MailboxState`).
    GetMailboxState {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// On the primary: re-issue its own certificate vouching for this device's push wake key
    /// (an ML-KEM-768 public key, base64url), and answer with it (`DeviceCertificateInfo`).
    /// Refused on any other device: only the root certifies.
    CertifyWakeKey {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        wake_key_b64: String,
    },
    /// On a device that holds no account yet: start a pairing (`DeviceJoinOffer`). `label` is
    /// what to call this device (1 to 64 characters); `tenant_origin` is the page's origin, which
    /// the QR code names so the approving page reads the same drop box.
    DeviceJoinBegin {
        request_id: Uuid,
        label: String,
        tenant_origin: String,
        /// This device's push wake key (ML-KEM-768 public key, base64url), when it has one: the
        /// root certifies it with the device, so a push registration can be checked against it.
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        wake_key_b64: Option<String>,
        /// A sign-in window (pq-oauth's consent pop-up) names the app it signs in for: its code
        /// commits to it, the approver is shown it, and the window is given no certificate and
        /// becomes no device the account keeps. `label` is then ignored.
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        sign_in_window: Option<String>,
    },
    /// The approver's hello, from the drop box (`DeviceJoinShortCode`).
    DeviceJoinHello {
        request_id: Uuid,
        pairing_id: Uuid,
        hello_b64: String,
    },
    /// Whether the person saw the same code on both screens (`DeviceJoinConfirmed`). `false`
    /// ends the pairing.
    DeviceJoinConfirm {
        request_id: Uuid,
        pairing_id: Uuid,
        codes_match: bool,
    },
    /// The sealed grant, from the drop box: open it, enrol this device, and sign in
    /// (`DeviceJoined`, then `ConnectSuccess`). Refused unless the codes were confirmed here.
    DeviceJoinGrant {
        request_id: Uuid,
        pairing_id: Uuid,
        grant_b64: String,
        #[cfg_attr(feature = "typescript", ts(type = "SessionSecuritySettings"))]
        session_security_settings: SessionSecuritySettings,
        #[cfg_attr(feature = "typescript", ts(type = "PreSharedKey | null"))]
        server_password: Option<PreSharedKey>,
    },
    /// On the primary: answer a new device's offer, scanned as `qr_text` and fetched as
    /// `offer_b64` (`DeviceApproveShortCode`). `handover` hands the new device the identity root.
    DeviceApproveBegin {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        qr_text: String,
        offer_b64: String,
        handover: bool,
    },
    /// Whether the person saw the same code on both screens. Only `true` seals a grant
    /// (`DeviceApproveGrant`); `false` ends the pairing with nothing sealed.
    DeviceApproveConfirm {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        pairing_id: Uuid,
        codes_match: bool,
    },
    /// The new primary said `DeviceJoined { primary: true }`: with its `handover_proof_b64` as
    /// `proof_b64`, verified under this device's root for this pairing and the device it sealed
    /// for, this device deletes the root and signs as a certified device from now on
    /// (`DeviceHandedOver`). Without a valid proof it keeps the root.
    DeviceHandoverComplete {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        pairing_id: Uuid,
        proof_b64: Option<String>,
    },
    /// Every account record this agent holds, stamped, with the lease it knows of
    /// (docs/AGENT-HANDOVER.md). Answered with `AccountRecordsExported` or `HandoverFailure`.
    ExportAccountRecords {
        request_id: Uuid,
        /// When this agent holds the lease, extend it this long from now: the page mirroring
        /// it says how long it may go unheard from. `None` reads without renewing.
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        renew_lease_for_ms: Option<u64>,
        /// Include the window's values (`AccountRecordKey::PageValues`). Asked by a page whose
        /// importer reads them; absent from an older page, which then never receives the kind.
        #[serde(default)]
        with_page_values: bool,
        /// Include the accounts' file keys (`AccountRecordKey::FileKeys`), which the asker signs
        /// in with. Absent from an older page: its browser would take account records it cannot
        /// open, so the installed agent refuses it whole (`HandoverRefusalDetail::PageOutdated`).
        #[serde(default)]
        with_file_keys: bool,
        /// The kept sessions alone: what a browser gives an installed agent that restarted, and
        /// the only records it compares with their stamps. An installed agent lends those of the
        /// accounts the asker signed in to, for a page to give back after a restart, and leaves
        /// the lease as it is.
        #[serde(default)]
        only_kept_sessions: bool,
    },
    /// Merge `records` newest-wins and take or follow the lease. Answered with
    /// `AccountRecordsImported` or `HandoverFailure`.
    ImportAccountRecords {
        request_id: Uuid,
        records: AccountRecords,
        lease: LeaseIntent,
    },
    /// The lease this agent knows of; answered with `WriterLeaseState` or `HandoverFailure`.
    GetWriterLease {
        request_id: Uuid,
    },
    /// Who asked for, or gave, this agent's account records. Answered with `RecordCopies`, or
    /// `HandoverFailure` for one that is not a page. Asked only of an agent that greets with
    /// `lists_record_copies`: an older one does not answer.
    ListRecordCopies {
        request_id: Uuid,
    },
    /// Whether this agent can make `cid` a new recovery phrase. Answered with `RecoveryRoot`.
    /// Asked only of an agent that greets with `lists_record_copies`, or of the page's own.
    RecoveryRoot {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// The file transfers the agent holds for this session; see
    /// `HeldFileTransfersSuccess`.
    HeldFileTransfers {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// What this connection's windows say of their member, sent again every half minute: when
    /// anyone last pressed, typed, scrolled or touched in any of them (`idle_since_ms`, ms since
    /// the Unix epoch), and whether any has a call, a transfer, an unsent message or an unsaved
    /// edit open (`busy`). An automatic install waits until every connection that says this is
    /// quiet and none is busy. Answered with `UpdateStatus`.
    UpdateSetActivity {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        idle_since_ms: u64,
        busy: bool,
    },
    /// Moves the files a browser kept to the installed agent (docs/AGENT-HANDOVER.md, "Files").
    /// Answered with `KeptFiles`.
    KeptFiles {
        request_id: Uuid,
        step: KeptFilesStep,
    },
    /// Moves the conversations a browser kept to the installed agent (docs/AGENT-HANDOVER.md,
    /// "Conversations"). Answered with `KeptMessages`.
    KeptMessages {
        request_id: Uuid,
        step: KeptMessagesStep,
    },
    /// Deletes a signed-out account from this agent's store: its account file, mailbox key and
    /// kept session, with what it received and what was said in it, as a handover removes them.
    /// Refused while the account has a session here: Deregister or Disconnect it first. The
    /// server is not asked; `Deregister` is the request that deletes the account there.
    /// Answered with `RemoveLocalAccountSuccess` (also when nothing was stored for it) or
    /// `RemoveLocalAccountFailure`.
    RemoveLocalAccount {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// The session's latest network topology and every peer's current path selections.
    /// Answered with `GetNetworkTopologySuccess` or `GetNetworkTopologyFailure`; later changes
    /// arrive as `NetworkTopologyNotification` and `PathSelectionNotification`, unless `once`: a
    /// window that only reads the selections as they are does not start them.
    GetNetworkTopology {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        once: Option<bool>,
    },
    /// Pins `path` for this peer's `traffic_class` on this device until `UnpinPath` or the
    /// session ends. A pin gives up no route that works; a pinned path that stays broken is left for
    /// the outage and taken up again. Answered with `PinPathSuccess` or `PinPathFailure`.
    PinPath {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        traffic_class: TrafficClassReport,
        path: PathCategory,
    },
    /// Returns this peer's `traffic_class` to automatic selection, which keeps the current path
    /// while it works. Answered with `UnpinPathSuccess` or `UnpinPathFailure`.
    UnpinPath {
        request_id: Uuid,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        traffic_class: TrafficClassReport,
    },
    /// Shows on this connection which accounts its browser holds a copy of (account_proof.rs).
    /// Answered with `AccountProof`. Asked only of an agent that greets with
    /// `takes_account_proofs`, or of the page's own.
    AccountProof {
        request_id: Uuid,
        step: AccountProofStep,
    },
    /// This computer's CPU and memory, and the agent's own part of them, for the About page.
    /// Answered with `MachineStatsResponse`, or `MachineStatsFailure` to an asker that is not a
    /// page. Asked only of an agent that greets with `machine_stats`.
    MachineStats {
        request_id: Uuid,
    },
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct ConnectionManagementSuccess {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub message: String,
}

/// Response from a batched request containing results in the same order as input commands
#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct BatchedResponseData {
    /// CID is 0 for batched responses (batch is not tied to a single session)
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub results: Vec<InternalServiceResponse>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct ConnectionManagementFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub error: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum ConfigCommand {
    SetConnectionOrphan {
        allow_orphan_sessions: bool,
    },
    ClaimSession {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        session_cid: u64,
        only_if_orphaned: bool,
    },
    DisconnectOrphan {
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        session_cid: Option<u64>,
    },
    /// Release a session, marking it as orphaned without disconnecting.
    /// Called when the last browser tab with this CID closes.
    /// The session stays in server_connection_map but becomes immediately claimable.
    ReleaseSession {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        session_cid: u64,
    },
    /// Join a session another connection holds, keeping that connection
    /// attached too. A live session requires `proof`; an orphan is claimed as
    /// `ClaimSession` claims it. See kernel/requests/connection_management_attach.rs.
    AttachSession {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        session_cid: u64,
        proof: AttachProof,
        /// Whether this window can answer a security-key challenge, for an account whose
        /// sign-in asks for one. The challenge goes to this window alone, under this
        /// request's id. Absent from an older page, which is then told a key is needed.
        #[serde(default)]
        security_key: bool,
    },
    /// Hold a session this connection has: answered with `SessionAttached` and a token. Once
    /// the connection has presented that token (`AttachSession`), the session, when no
    /// connection has it, is given only to one that presents a token or the account's
    /// sign-in, not to a `ClaimSession`. Refused by an agent from before it. See kernel/requests/connection_management_hold.rs.
    HoldSession {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        session_cid: u64,
    },
    /// This window has the account (and, with `peer_cid`, that conversation)
    /// in front of the user, or no longer does. Native notices for what it
    /// shows are held back while it does.
    ReportFocus {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        session_cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        peer_cid: Option<u64>,
        focused: bool,
    },
    /// Say what this connection's client can do; answered with `AgentCapabilities`.
    DeclareCapabilities {
        capabilities: ClientCapabilities,
    },
    /// This window has `peer_cid` in front of the user (an open chat or call) until `until`,
    /// Unix milliseconds. The agent keeps that peer connected, redialling it, and the window
    /// repeats the declaration while it stays open. Instead of dialling itself, for an agent
    /// that `supervises_p2p`; refused by one that does not.
    Interest {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        session_cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        peer_cid: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        until: u64,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct SessionInformation {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub username: String,
    pub server_address: String,
    #[cfg_attr(
        feature = "typescript",
        ts(type = "Record<string, PeerSessionInformation>")
    )]
    pub peer_connections: HashMap<u64, PeerSessionInformation>,
    /// The `host[:port]` the account registered to, as the user typed it (a hosted
    /// tenant as `acme.work.avarok.net`, an IP as the IP). The resolved address
    /// (`SessionInformation::server_address`) is, behind an edge, shared by many
    /// workspaces. `None` for an account registered before the agent recorded it.
    #[serde(default)]
    pub server_host: Option<String>,
    /// The identity the session's account registered with, and its pinned server.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub identity: Option<AccountIdentity>,
    /// Where the session stands, and the dot to draw beside its row (`SessionRowStatus::dot`).
    /// Always sent; a reader of an older agent's answer finds neither.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub status: Option<SessionRowStatus>,
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub dot: Option<SessionDot>,
    /// Until when the session's resume credential lasts (Unix milliseconds, UTC); absent
    /// when it holds none.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null", optional))]
    pub resume_valid_until_utc: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct Accounts {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(
        feature = "typescript",
        ts(type = "Record<string, AccountInformation>")
    )]
    pub accounts: HashMap<u64, AccountInformation>,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AccountInformation {
    pub username: String,
    pub full_name: String,
    #[cfg_attr(
        feature = "typescript",
        ts(type = "Record<string, PeerSessionInformation>")
    )]
    pub peers: HashMap<u64, PeerSessionInformation>,
    /// The `host[:port]` the account registered to, as the user typed it (a hosted
    /// tenant as `acme.work.avarok.net`, an IP as the IP). The resolved address
    /// (`SessionInformation::server_address`) is, behind an edge, shared by many
    /// workspaces. This is the server a `Connect` for the account must name. `None` when
    /// it could not be read.
    #[serde(default)]
    pub server_host: Option<String>,
    /// The highest session security level this account can sign in at: the level it
    /// registered with, held in its static ratchet. The SDK refuses a Connect asking
    /// for more (`SessionSecurityExceedsRegistration`), so the login form offers no
    /// more. `None` when the stored account could not be read.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(type = "SecurityLevel | null"))]
    pub registered_security_level: Option<SecurityLevel>,
    /// The identity the account registered with, and its pinned server: what the UI lists
    /// for a `ConnectIdentity`. `None` for a typed password's account.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub identity: Option<AccountIdentity>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct PeerSessionInformation {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    pub peer_username: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum InternalServicePayload {
    Request(InternalServiceRequest),
    Response(InternalServiceResponse),
}

impl From<InternalServiceResponse> for InternalServicePayload {
    fn from(response: InternalServiceResponse) -> Self {
        InternalServicePayload::Response(response)
    }
}

impl From<InternalServiceRequest> for InternalServicePayload {
    fn from(request: InternalServiceRequest) -> Self {
        InternalServicePayload::Request(request)
    }
}

impl InternalServiceRequest {
    /// The session this request acts on, when it names one.
    ///
    /// Used to check that the caller owns the session before the request is
    /// dispatched. Every handler previously took `cid` straight off the wire and
    /// acted on it, while the connection's own identity sat unused in scope — so
    /// a request could name any session it liked. WebSocket is exempt from CORS,
    /// which made that reachable from any page a user happened to visit.
    ///
    /// `None` for the six variants that legitimately precede or span a session:
    /// Connect, Register, GetSessions, GetAccountInformation,
    /// ConnectionManagement (which is how a session is claimed in the first
    /// place) and Batched (whose inner commands are each checked on dispatch).
    pub fn session_cid(&self) -> Option<u64> {
        match self {
            Self::Message { cid, .. } => Some(*cid),
            Self::GetPeerIdentity { cid, .. } => Some(*cid),
            Self::AcceptPeerIdentityKey { cid, .. } => Some(*cid),
            Self::GetDeviceStanding { cid, .. } => Some(*cid),
            Self::RecoveryRoot { cid, .. } => Some(*cid),
            Self::ListAccountDevices { cid, .. } => Some(*cid),
            Self::RevokeAccountDevice { cid, .. } => Some(*cid),
            Self::WithdrawOwnDevice { cid, .. } => Some(*cid),
            Self::GetDeviceCertificate { cid, .. } => Some(*cid),
            Self::MailboxSend { cid, .. } => Some(*cid),
            Self::MailboxTake { cid, .. } => Some(*cid),
            Self::MailboxCommit { cid, .. } => Some(*cid),
            Self::GetMailboxState { cid, .. } => Some(*cid),
            Self::CertifyWakeKey { cid, .. } => Some(*cid),
            Self::DeviceApproveBegin { cid, .. } => Some(*cid),
            Self::DeviceApproveConfirm { cid, .. } => Some(*cid),
            Self::DeviceHandoverComplete { cid, .. } => Some(*cid),
            Self::Disconnect { cid, .. } => Some(*cid),
            Self::MediaOpen { cid, .. } => Some(*cid),
            Self::MediaSend { cid, .. } => Some(*cid),
            Self::MediaClose { cid, .. } => Some(*cid),
            Self::Deregister { cid, .. } => Some(*cid),
            Self::RemoveLocalAccount { cid, .. } => Some(*cid),
            Self::SendFile { cid, .. } => Some(*cid),
            Self::RespondFileTransfer { cid, .. } => Some(*cid),
            Self::DownloadFile { cid, .. } => Some(*cid),
            Self::DeleteVirtualFile { cid, .. } => Some(*cid),
            Self::PickFile { cid, .. } => Some(*cid),
            Self::StageUploadChunk { cid, .. } => Some(*cid),
            Self::ReadPulledFileChunk { cid, .. } => Some(*cid),
            Self::HeldFileTransfers { cid, .. } => Some(*cid),
            Self::ReceivedFileAction { cid, .. } => Some(*cid),
            Self::ListAllPeers { cid, .. } => Some(*cid),
            Self::ListRegisteredPeers { cid, .. } => Some(*cid),
            Self::PeerConnect { cid, .. } => Some(*cid),
            Self::PeerDisconnect { cid, .. } => Some(*cid),
            Self::GetNetworkTopology { cid, .. } => Some(*cid),
            Self::PinPath { cid, .. } => Some(*cid),
            Self::UnpinPath { cid, .. } => Some(*cid),
            Self::PeerConnectAccept { cid, .. } => Some(*cid),
            Self::PeerRegister { cid, .. } => Some(*cid),
            Self::PeerRegisterRespond { cid, .. } => Some(*cid),
            Self::LocalDBGetKV { cid, .. } => Some(*cid),
            Self::LocalDBSetKV { cid, .. } => Some(*cid),
            Self::LocalDBDeleteKV { cid, .. } => Some(*cid),
            Self::LocalDBGetAllKV { cid, .. } => Some(*cid),
            Self::LocalDBClearAllKV { cid, .. } => Some(*cid),
            Self::GroupCreate { cid, .. } => Some(*cid),
            Self::GroupCreateAppTopic { cid, .. } => Some(*cid),
            Self::GroupLeave { cid, .. } => Some(*cid),
            Self::GroupEnd { cid, .. } => Some(*cid),
            Self::GroupMessage { cid, .. } => Some(*cid),
            Self::GroupInvite { cid, .. } => Some(*cid),
            Self::GroupRespondRequest { cid, .. } => Some(*cid),
            Self::GroupKick { cid, .. } => Some(*cid),
            Self::GroupListGroupsFor { cid, .. } => Some(*cid),
            Self::GroupListJoined { cid, .. } => Some(*cid),
            Self::GroupRequestJoin { cid, .. } => Some(*cid),
            Self::SendReliable { cid, .. } => Some(*cid),
            Self::ConversationSend { cid, .. }
            | Self::ConversationResend { cid, .. }
            | Self::ConversationEdit { cid, .. }
            | Self::ConversationDelete { cid, .. }
            | Self::ConversationReact { cid, .. }
            | Self::ConversationMarkRead { cid, .. }
            | Self::ConversationRecord { cid, .. }
            | Self::ConversationPatch { cid, .. }
            | Self::ConversationClear { cid, .. }
            | Self::ConversationList { cid, .. }
            | Self::ConversationPage { cid, .. }
            | Self::SetAccountPreferences { cid, .. }
            | Self::GetAccountPreferences { cid, .. } => Some(*cid),
            Self::SignInManagement { cid, .. } => Some(*cid),
            Self::IdentityBinding { cid, .. } => Some(*cid),
            Self::BrowserConsole { cid, .. } => Some(*cid),
            Self::FetchLinkPreview { cid, .. } => Some(*cid),
            Self::TestTurnServer { cid, .. } => Some(*cid),
            Self::AppFetch { cid, .. }
            | Self::AppFetchCredit { cid, .. }
            | Self::AppFetchCancel { cid, .. }
            | Self::GetAppNetUsage { cid, .. }
            | Self::AppKv { cid, .. }
            | Self::IhttpSend { cid, .. }
            | Self::AppSessionOpen { cid, .. }
            | Self::AppSessionSend { cid, .. }
            | Self::AppSessionClose { cid, .. }
            | Self::AppsGetAgentSettings { cid, .. }
            | Self::AppsSetAgentSettings { cid, .. }
            | Self::GetVolunteerSettings { cid, .. }
            | Self::SetVolunteerSettings { cid, .. }
            | Self::GetVpnSettings { cid, .. }
            | Self::SetVpnSettings { cid, .. }
            | Self::VpnAct { cid, .. }
            | Self::GetVpnOffer { cid, .. }
            | Self::SetVpnOffer { cid, .. }
            | Self::AppNoticePost { cid, .. }
            | Self::AppRemindersSync { cid, .. } => Some(*cid),
            // Exhaustive on purpose: no `_` arm.
            //
            // The catch-all made this gate fail OPEN by omission — a variant
            // added later would silently be exempt from the ownership check in
            // requests/mod.rs, with nothing to notice. Naming the six turns
            // that into a compile error for the next variant, which is the only
            // reliable place to catch it.
            //
            // These six legitimately precede or span a session:
            //   Connect / Register /
            //   RecoverAccount /
            //   DeviceJoin*            — there is no session yet.
            //   Batched                — the inner requests are gated one by one.
            //   ConnectionManagement   — carries its target inside
            //                            `management_command`; gated in
            //                            requests/connection_management_auth.rs.
            //   GetSessions /
            //   GetAccountInformation  — enumerate what this agent holds.
            //   NoticeSubscribe /
            //   NoticeSetMuted /
            //   NoticeNetworkUsage /
            //   NoticeSetVolunteering /
            //   NoticeVpn /
            //   NoticeSetVpn           — the native app's plane, gated by its
            //                            launch token (kernel/notices).
            //   *AccountRecords /
            //   GetWriterLease /
            //   AccountProof /
            //   ListRecordCopies       — the agent's handover (kernel/handover): every
            //                            account at once, gated to an admitted page.
            //   KeptFiles /
            //   KeptMessages           — the same handover's files and conversations.
            //   Update*                — the agent's own updater: no session's
            //                            (kernel/updates); UpdateInstallResult is
            //                            gated by the launch token.
            //   SecurityKeyAnswer /
            //   SecurityKeyDecline     — a sign-in's challenge has no session yet;
            //                            gated by the connections the challenge was
            //                            sent to (kernel/sign_in/key_relay.rs).
            //   Identity* / ServerDiscovery /
            //   RegisterIdentity /
            //   ConnectIdentity        — the agent's identity, and accounts with no
            //                            session yet (kernel/identity).
            //   OperatorStats          — the agent's own operator key, no session's;
            //                            read-only counts (kernel/operator.rs).
            //   GetVpnBlock /
            //   EndVpnBlock            — the computer is blocked and nobody can sign in:
            //                            names no account, and refused while one signed
            //                            in here has the block (kernel/vpn/block.rs).
            //   MachineStats           — the computer's figures, no session's; gated to an
            //                            admitted page (requests/machine_stats.rs).
            Self::Connect { .. }
            | Self::Register { .. }
            | Self::RecoverAccount { .. }
            | Self::DeviceJoinBegin { .. }
            | Self::DeviceJoinHello { .. }
            | Self::DeviceJoinConfirm { .. }
            | Self::DeviceJoinGrant { .. }
            | Self::IdentityStatus { .. }
            | Self::IdentityCreate { .. }
            | Self::IdentityUnlock { .. }
            | Self::IdentityLock { .. }
            | Self::IdentityExport { .. }
            | Self::IdentitySignChallenge { .. }
            | Self::IdentityImport { .. }
            | Self::ServerDiscovery { .. }
            | Self::RegisterIdentity { .. }
            | Self::ConnectIdentity { .. }
            | Self::Batched { .. }
            | Self::ConnectionManagement { .. }
            | Self::GetSessions { .. }
            | Self::GetAccountInformation { .. }
            | Self::NoticeSubscribe { .. }
            | Self::NoticeSetMuted { .. }
            | Self::NoticeNetworkUsage { .. }
            | Self::NoticeSetVolunteering { .. }
            | Self::NoticeVpn { .. }
            | Self::NoticeSetVpn { .. }
            | Self::ExportAccountRecords { .. }
            | Self::ImportAccountRecords { .. }
            | Self::GetWriterLease { .. }
            | Self::ListRecordCopies { .. }
            | Self::AccountProof { .. }
            | Self::KeptFiles { .. }
            | Self::KeptMessages { .. }
            | Self::UpdateGetStatus { .. }
            | Self::UpdateCheckNow { .. }
            | Self::UpdateApply { .. }
            | Self::UpdateSetSettings { .. }
            | Self::UpdateSetActivity { .. }
            | Self::UpdateInstallResult { .. }
            | Self::SecurityKeyAnswer { .. }
            | Self::SecurityKeyDecline { .. }
            | Self::GetVpnBlock { .. }
            | Self::EndVpnBlock { .. }
            | Self::OperatorStats { .. }
            | Self::MachineStats { .. } => None,
        }
    }
}

#[cfg(test)]
#[path = "pending_invites_tests.rs"]
mod pending_invites_tests;

/// The session settings the wire tests send. Chosen here, not defaulted: the SDK has no default
/// for them, and what a test sends should be what it says.
#[cfg(test)]
pub(crate) fn test_session_security_settings() -> SessionSecuritySettings {
    use citadel_types::crypto::{
        CryptoParameters, EncryptionAlgorithm, HeaderObfuscatorSettings, KemAlgorithm, SecrecyMode,
        SecurityLevel, SigAlgorithm,
    };
    SessionSecuritySettings {
        security_level: SecurityLevel::Standard,
        secrecy_mode: SecrecyMode::BestEffort,
        crypto_params: CryptoParameters::new(
            EncryptionAlgorithm::AES_GCM_256,
            KemAlgorithm::MlKem1024Fips203,
            SigAlgorithm::None,
        ),
        header_obfuscator_settings: HeaderObfuscatorSettings::default(),
    }
}

#[cfg(test)]
mod browser_console_wire_tests;
#[cfg(test)]
mod pulled_read_wire_tests;
#[cfg(test)]
mod received_file_action_wire_tests;
#[cfg(test)]
#[path = "sign_in_wire_tests.rs"]
mod sign_in_wire_tests;
#[cfg(test)]
mod staged_upload_wire_tests;
#[cfg(test)]
mod types_hash_tests;
#[cfg(test)]
mod wire_bytes_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_is_error_derive() {
        let success_response = InternalServiceResponse::ConnectSuccess(ConnectSuccess {
            cid: 0,
            request_id: None,
            identity: None,
            resume_valid_until_utc: None,
            resume_max_lifetime_s: None,
        });
        let error_response = InternalServiceResponse::ConnectFailure(ConnectFailure::new(
            0,
            None,
            "test".to_string(),
            false,
        ));
        assert!(!success_response.is_error());
        assert!(error_response.is_error());
    }

    #[test]
    fn test_is_notification_derive() {
        let success_response = InternalServiceResponse::ConnectSuccess(ConnectSuccess {
            cid: 0,
            request_id: None,
            identity: None,
            resume_valid_until_utc: None,
            resume_max_lifetime_s: None,
        });
        let notification_response =
            InternalServiceResponse::PeerRegisterNotification(PeerRegisterNotification {
                cid: 0,
                peer_cid: 0,
                peer_username: "".to_string(),
                request_id: None,
            });
        assert!(!success_response.is_notification());
        assert!(notification_response.is_notification());
    }

    #[test]
    fn test_request_id_derive() {
        let request_id = Uuid::new_v4();
        let request = InternalServiceRequest::Connect {
            request_id,
            username: "test".to_string(),
            server_address: "bench.work.avarok.net".to_string(),
            password: Some(SecBuffer::from(vec![])),
            security_key: false,
            recovery_phrase: None,
            resume_lifetime_s: None,
            connect_mode: ConnectMode::Standard { force_login: false },
            udp_mode: UdpMode::Enabled,
            keep_alive_timeout: None,
            session_security_settings: test_session_security_settings(),
            server_password: None,
            admission_token: None,
        };
        assert_eq!(request.request_id(), Some(&request_id));
    }

    #[test]
    fn test_cid_derive() {
        let cid = 1234;
        let request = InternalServiceResponse::ConnectSuccess(ConnectSuccess {
            cid,
            request_id: None,
            identity: None,
            resume_valid_until_utc: None,
            resume_max_lifetime_s: None,
        });

        assert_eq!(request.cid(), cid);
    }

    // Test that triggers TypeScript export when running tests with typescript feature
    #[cfg(feature = "typescript")]
    #[test]
    fn trigger_typescript_export() {
        use ts_rs::TS;

        // Access type information to trigger export
        let _ = InternalServiceRequest::name();
        let _ = InternalServiceResponse::name();
        let _ = InternalServicePayload::name();
    }
}
