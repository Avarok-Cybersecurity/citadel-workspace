//! What the tunnel's decisions take and give: the events, and the commands for the shell.

use citadel_internal_service_types::vpn::VpnStopReason;
use citadel_sdk::types::proto::vpn::VpnPathRefusal;
use citadel_sdk::vpn::citadel_vpn::{
    ClientChoices, CloseReason, Grant, IpNet, Plan, PlanBuildError, RefuseReason, Want,
};

/// What an account's settings ask of its tunnel.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Asked {
    pub(crate) want: Want,
    pub(crate) choices: ClientChoices,
    /// The kill switch.
    pub(crate) block_when_dropped: bool,
}

/// How the read pipeline ended, as far as the decisions go.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Ending {
    Refused(RefuseReason),
    Closed(CloseReason),
    GrantChanged(Grant),
    PathTooNarrow,
    /// The path to the server may not carry VPN traffic.
    PathRefused(VpnPathRefusal),
    /// The device or the connection went away, or I/O failed: worth another attempt.
    Lost,
    /// The server's listed entry does not hold: it is not used.
    Unusable(VpnStopReason),
}

/// Why the helper ended what was in force by itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Because {
    WorkspaceAway,
    /// It heard nothing of the agent, or the agent was gone.
    AgentSilent,
    /// It could not read its own record of what was in force.
    Unread,
}

/// How handing the plan over failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ApplyFailed {
    /// Nothing of the plan is in force.
    Refused,
    /// The rules are in force, and their device could not be used.
    NoDevice,
    /// No helper answered: the plan was not handed over.
    NotReached { now_ms: u64 },
    /// The helper's connection ended first: nobody said whether the rules are there.
    HelperGone { now_ms: u64 },
}

/// Why a server that answers is not taken for the account's workspace server.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum KeyDoubt {
    /// It names no key, where the one before it did: asked again until one does.
    NotNamed,
    /// The key the account pinned could not be read here: the server did nothing.
    Unreadable,
    /// It names another key than the account pinned: the session is given up.
    Another,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Event {
    TurnOn {
        server: u64,
    },
    /// The settings changed: the tunnel is made again as they ask, over what is in force.
    Change {
        server: u64,
        asked: Asked,
    },
    TurnOff,
    /// The exit granted; `local` is the networks this machine is on now.
    Granted {
        grant: Grant,
        local: Vec<IpNet>,
    },
    Applied,
    ApplyFailed(ApplyFailed),
    Ended(Ending),
    /// The running tunnel stopped carrying packets.
    StoppedCarrying {
        now_ms: u64,
    },
    /// The running tunnel's path was looked at: whether it carries packets.
    PathLooked {
        carries: bool,
    },
    RetryDue,
    /// "Continue" on the overlap notice.
    Continue,
    Pause {
        seconds: u32,
        now_ms: u64,
    },
    /// The pause ran out, or "Resume now".
    Resume {
        now_ms: u64,
    },
    /// The account's session to its workspace server ended: the connection to the exit went with
    /// it.
    SessionAway {
        now_ms: u64,
    },
    /// The account is signed in again.
    SessionBack,
    /// The server that answered the account's sign-in is not known to be its workspace's.
    ServerKey {
        doubt: KeyDoubt,
        now_ms: u64,
    },
    /// The helper put everything back, or could not be reached for it.
    PutBack,
    NotPutBack,
    /// Time to ask it again.
    StopDue,
    /// The helper answered [`Command::Hold`]: whether it blocks, and when it ends that by itself.
    Held {
        blocks: bool,
        ends_ms: Option<u64>,
    },
    /// The helper answered the agent's word that it is alive: whether anything of the tunnel's is
    /// in force, and when the helper ends a block by itself.
    Heard {
        in_force: bool,
        ends_ms: Option<u64>,
    },
    /// The helper's time was up: it put everything back, and said why.
    BlockEnded(Because),
    /// The helper's connection ended: it crashed, or was replaced.
    HelperGone {
        now_ms: u64,
    },
    /// Time to ask the helper for the block again.
    HoldDue,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Command {
    /// Ask `server` for `want` on its connection's VPN datagrams.
    Open {
        server: u64,
        want: Want,
    },
    /// Hand the plan to the helper, which replaces what it has in force without a gap.
    Apply(Plan),
    /// Carry packets between the adopted device and the connection.
    Read,
    /// End the pipelines; the machine stays as it is.
    Quiet,
    /// Have the helper put everything back: a turn-off or a pause, or where the kill switch is
    /// off. Answered by [`Event::PutBack`] or [`Event::NotPutBack`].
    Stop,
    StopIn {
        ms: u32,
    },
    /// Have the helper block with no tunnel. Answered by [`Event::Held`] or
    /// [`Event::HelperGone`]. The helper counts the block's time from `away_since_ms`, when the
    /// workspace went away; with none it is there, and the block has no end.
    Hold {
        away_since_ms: Option<u64>,
    },
    /// Put this plan's rules in force and block with them, no tunnel behind them: a pause is
    /// over. Answered as [`Command::Hold`] is.
    Block(Plan),
    HoldIn {
        ms: u32,
    },
    RetryIn {
        ms: u32,
    },
    ResumeAt {
        ms: u64,
    },
    /// Logged for whoever runs a machine no person watches: the VPN is off and traffic goes out
    /// without it, or it is back.
    Unprotected,
    ProtectedAgain,
    /// A person's block ended by the helper's clock, for this reason: they may not be looking.
    BlockingEnded(VpnStopReason),
    /// Something the shell logs: nothing was changed.
    NotPlanned(PlanBuildError),
}
