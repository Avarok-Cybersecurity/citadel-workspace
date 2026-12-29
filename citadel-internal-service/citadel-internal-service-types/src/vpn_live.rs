//! What a running tunnel is measured to do: `VpnStatus::live`. A figure or a path the agent does
//! not know is absent, never guessed.

use serde::{Deserialize, Serialize};

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// What carries the tunnel's packets to its server.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnCarrier {
    /// Nobody between this computer and the server.
    Direct,
    /// A contact who relays for others.
    Contact {
        #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
        cid: Option<u64>,
    },
    /// A relay, by the name its list gives it.
    Relay { name: Option<String> },
}

/// The tunnel as it runs, sent as its path changes and at least every `again_within_ms`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnLive {
    /// `None` while the agent does not know it.
    pub carrier: Option<VpnCarrier>,
    /// When this carrier began to carry the tunnel, in Unix milliseconds. Another relay is the
    /// same carrier; another contact is not.
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub since_utc_ms: Option<u64>,
    /// Round trip to the server on this path, once measured.
    pub rtt_ms: Option<u32>,
    /// Bits per second into the tunnel and out of it, over the last interval; `None` until one
    /// has passed.
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub sent_bps: Option<u64>,
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub received_bps: Option<u64>,
    /// The next report comes within this time, also when nothing changed.
    pub again_within_ms: u32,
}
