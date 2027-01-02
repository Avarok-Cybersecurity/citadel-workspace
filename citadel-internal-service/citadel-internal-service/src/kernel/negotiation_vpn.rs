//! What a session's lanes carry for the VPN beyond its roles: its exit, whom its workspace server
//! is asked to confirm it to (docs/plans/vpn/07 §7.10), and what each peer said.

use super::{ExitSays, Hellos};
use crate::kernel::vpn::usable::Heard;
use citadel_proto::constants::{protocol_version_at_least, MEMBER_CONFIRM_SINCE};
use citadel_proto::prelude::NegotiationLane;
use citadel_sdk::citadel_negotiation::{ConnectionId, Hello, SettingId};
use citadel_sdk::logging::debug;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::VpnHelloBody;
use citadel_sdk::vpn::ExitHost;
use std::collections::BTreeSet;
use std::time::Duration;

/// How long signing out waits for the workspace server to hear that nothing is asked any more.
const GOODBYE_WAITS: Duration = Duration::from_secs(1);

/// Whether the workspace server, or the peer's agent, at `version` takes part in confirming a
/// member to the computer whose VPN it uses.
pub(crate) fn confirms_members(version: Option<u32>) -> bool {
    protocol_version_at_least(version, MEMBER_CONFIRM_SINCE)
}

impl<R: Ratchet> Hellos<R> {
    /// `peer`'s latest Hello on the channel `connection`: kept while that channel's lane is the
    /// peer's.
    pub(crate) fn heard(&mut self, peer: u64, connection: ConnectionId, hello: Hello) {
        if let Some(sent) = self.peer_lanes.get_mut(&peer) {
            if sent.lane.connection() == connection {
                sent.heard = Some(hello);
            }
        }
    }

    /// What `peer` proved and said on this session's channel with it.
    pub(crate) fn heard_from(&self, peer: u64) -> Heard<'_> {
        let sent = self.peer_lanes.get(&peer);
        Heard {
            proved: sent.and_then(|sent| sent.proved),
            hello: sent.and_then(|sent| sent.heard.as_ref()),
            laneless: self.laneless.contains(&peer),
        }
    }

    /// Each connected peer, and what it proved and said.
    pub(crate) fn peers_heard(&self) -> impl Iterator<Item = (u64, Heard<'_>)> {
        self.peer_lanes
            .keys()
            .map(|peer| (*peer, self.heard_from(*peer)))
    }

    /// The exit this session runs, or none, said again on each lane whose Hello it changes.
    pub(crate) fn set_exit(&mut self, exit: Option<ExitSays>) {
        self.says.exit = exit;
        self.say_again();
    }

    /// The workspace's setting for connection records: an exit that follows it goes by it, and its
    /// offer is said again where that changed it.
    pub(crate) fn workspace_records(&mut self, host: &ExitHost<()>, on: bool) {
        if !host.workspace_records(on) {
            return;
        }
        if let (Some(exit), Some(offer)) = (&mut self.says.exit, host.offer()) {
            exit.offer = offer;
            self.say_again();
        }
    }

    /// The computers the workspace server is asked to confirm this account to, all of them.
    pub(crate) fn confirm_me_to(&mut self, computers: BTreeSet<u64>) {
        self.says.confirm_me_to = computers;
        self.say_again();
    }

    /// The link's server is the account's workspace: it hears what was held back until then.
    pub(crate) fn server_is_known(&mut self) {
        self.says.server_known = true;
        self.say_again();
    }

    /// Asks the workspace server for its answer anew, as `round`.
    pub(crate) fn ask_anew(&mut self, round: u64) {
        self.says.round = round;
        self.say_again();
    }

    /// The last thing a session that is signed out says to its workspace server: it asks for no
    /// computer any more, and offers none. `None` when it never spoke of either.
    pub(crate) fn goodbye(&self) -> Option<Goodbye<R>> {
        let sent = self.server.as_ref()?;
        let (hello, round) = self.says.goodbye(&sent.hello)?;
        if let Err(why) = sent.lane.resend_hello(hello) {
            debug!(target: "citadel", "[Negotiation] the server's lane: no goodbye: {why}");
            return None;
        }
        let lane = sent.lane.clone();
        Some(Goodbye { lane, round })
    }
}

/// A goodbye on its way: a session ended before the server answered it may take it along.
pub(crate) struct Goodbye<R: Ratchet> {
    lane: NegotiationLane<R>,
    round: u64,
}

impl<R: Ratchet> Goodbye<R> {
    /// Waits for the server to have heard it, at most [`GOODBYE_WAITS`]: signing out goes on
    /// without a server that does not answer.
    pub(crate) async fn heard(self) {
        let answered = async {
            let mut seen = 0;
            while let Ok((count, hello)) = self.lane.peer_hello_after(seen).await {
                seen = count;
                let body = hello.body(SettingId::VPN).map(VpnHelloBody::decode);
                let says = body.and_then(Result::ok).and_then(|body| body.server);
                if says.is_some_and(|says| says.heard >= self.round) {
                    return;
                }
            }
        };
        if tokio::time::timeout(GOODBYE_WAITS, answered).await.is_err() {
            debug!(target: "citadel", "[Negotiation] the server did not answer the goodbye");
        }
    }
}
