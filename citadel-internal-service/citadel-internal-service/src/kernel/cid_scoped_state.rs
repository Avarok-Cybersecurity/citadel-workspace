//! Pruning of kernel-lifetime state that is keyed by CID.
//!
//! Three maps on the kernel are keyed by a CID pair and outlive the session
//! they describe: the two pending peer-signal maps and the username cache.
//! Nothing removed entries from them. They are inserted when a peer request
//! arrives and removed only when the local user explicitly answers it, so an
//! ignored request — the common case — stayed for the life of the process.
//!
//! That is a slow leak, but the sharper problem is staleness. A CID is
//! permanent per account, so an entry survives logout and reconnection and can
//! later be matched against a request the sender long since abandoned. It even
//! survives deregistration: the account is deleted and its pending signals are
//! still in memory.
//!
//! A CID can appear on either side of the key — as the local session for
//! requests addressed to it, and as the peer for requests it sent to others —
//! and both are dead once the session is gone, so both are pruned.

use crate::kernel::CitadelWorkspaceService;
use citadel_sdk::prelude::Ratchet;
use web_time::Instant;

/// What a single prune removed, so callers can log it and tests can assert it.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct PrunedCidState {
    pub pending_connects: usize,
    pub pending_registrations: usize,
    pub cached_usernames: usize,
}

impl PrunedCidState {
    pub fn total(&self) -> usize {
        self.pending_connects + self.pending_registrations + self.cached_usernames
    }
}

impl<T, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Drop CID-keyed kernel entries that a teardown has just invalidated.
    ///
    /// `peer_cid == None` is a session (C2S) teardown: everything mentioning
    /// `cid` on either side of the key is dead. `Some(peer)` is a P2P-only
    /// teardown, where the session survives — so only that pair goes, in both
    /// orderings. Pruning by `cid` there would discard pending requests from
    /// unrelated peers that are still perfectly live.
    ///
    /// A session teardown also stops the account's ILM and its supervisor: they end with
    /// the session.
    /// Its state is durable in LocalDB, so the next sign-in's ILM resumes it.
    pub fn prune_cid_scoped_state(&self, cid: u64, peer_cid: Option<u64>) -> PrunedCidState {
        if peer_cid.is_none() {
            self.forget_kept_session(cid);
            self.account_proofs.forget(cid);
            self.ilm_hosts.stop(cid);
            self.supervisors.stop(cid);
            self.telemetry_forget_session(cid);
            self.server_frames.detach(cid);
            self.apps.sessions.member_ended(cid);
            if let Some(net) = &self.apps.net {
                net.grants.session_ended(cid);
            }
            if let Some(relays) = &self.workspace_relays {
                relays.forget(cid);
            }
            if let Some(relays) = &self.citadel_relays {
                relays.cache.forget(cid);
            }
            if let Some(standby) = &self.web_transport {
                standby.forget(cid);
            }
        }
        self.peer_paths_forget(cid, peer_cid);
        self.prune_cid_keyed_maps(cid, peer_cid, None)
    }

    /// `cid`'s link to `peer_cid`, listed at `listed`, ended by a report, a dead path or a
    /// re-dial, not by the person. A connect request that arrived since asks for the next link
    /// and stays (inbound_connect/waiting.rs).
    pub(crate) fn prune_cid_scoped_state_of_ended_link(
        &self,
        cid: u64,
        peer_cid: u64,
        listed: Option<Instant>,
    ) -> PrunedCidState {
        self.peer_paths_forget(cid, Some(peer_cid));
        self.prune_cid_keyed_maps(cid, Some(peer_cid), listed)
    }

    /// The C2S link under a session that lives on dropped, and the agent is
    /// reconnecting it. What the dead link carried goes, as in a session
    /// teardown; the ILM does not. The session is not over, and nothing on the
    /// way back starts an ILM again -- stopping it here left a signed-in account
    /// unable to send until a window happened to declare again. Kept running,
    /// it holds what it has queued until the account's peers are back. The supervisor
    /// is the one that brings them back, so it stays too.
    pub fn prune_dropped_link_state(&self, cid: u64) -> PrunedCidState {
        // Nothing the server said about the account's installs holds while it cannot say more.
        if let Some(net) = &self.apps.net {
            net.grants.link_down(cid);
        }
        self.prune_cid_keyed_maps(cid, None, None)
    }

    fn prune_cid_keyed_maps(
        &self,
        cid: u64,
        peer_cid: Option<u64>,
        ended_link: Option<Instant>,
    ) -> PrunedCidState {
        let touches = |key: &(u64, u64)| match peer_cid {
            None => key.0 == cid || key.1 == cid,
            Some(peer) => *key == (cid, peer) || *key == (peer, cid),
        };

        let pending_connects = {
            let mut waiting = self.pending_peer_connects.write();
            match ended_link {
                Some(listed) => waiting.link_ended(listed, touches),
                None => waiting.drop_where(touches),
            }
        };
        let mut pruned = PrunedCidState {
            pending_connects,
            ..Default::default()
        };
        {
            let mut m = self.pending_peer_registrations.write();
            let before = m.len();
            m.retain(|k, _| !touches(k));
            pruned.pending_registrations = before - m.len();
        }
        {
            let mut m = self.peer_username_cache.write();
            let before = m.len();
            m.retain(|k, _| !touches(k));
            pruned.cached_usernames = before - m.len();
        }
        pruned
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_sdk::prelude::{PeerConnectionType, PeerSignal, StackedRatchet};

    type Svc = CitadelWorkspaceService<
        citadel_internal_service_connector::io_interface::in_memory::InMemoryInterface,
        StackedRatchet,
    >;

    fn signal(a: u64, b: u64) -> PeerSignal {
        PeerSignal::PostRegister {
            peer_conn_type: PeerConnectionType::LocalGroupPeer {
                session_cid: a,
                peer_cid: b,
            },
            inviter_username: "inviter".to_string(),
            invitee_username: None,
            ticket_opt: None,
            invitee_response: None,
        }
    }

    fn seeded() -> (Svc, tempfile::TempDir) {
        let transfers = tempfile::tempdir().unwrap();
        let (_c, svc): (_, Svc) = CitadelWorkspaceService::new_in_memory(
            crate::kernel::reconnect::policy::SERVER_RECONNECT,
            crate::BrowserTransferRoot::at(transfers.path().to_path_buf()),
            crate::kernel::requests::file::os_launcher_fake::recording(),
            citadel_sdk::prelude::CertVerification::SelfSignedAccepted,
            crate::tenant_host::for_tests(),
        );
        {
            let mut m = svc.pending_peer_registrations.write();
            m.insert((1, 2), signal(1, 2)); // 1 is the local session
            m.insert((3, 1), signal(3, 1)); // 1 appears as the peer
            m.insert((3, 4), signal(3, 4)); // unrelated
        }
        {
            let mut waiting = svc.pending_peer_connects.write();
            waiting.arrived((1, 2), signal(1, 2), Instant::now());
            waiting.arrived((3, 4), signal(3, 4), Instant::now());
        }
        {
            let mut m = svc.peer_username_cache.write();
            m.insert((1, 2), "bob".into());
            m.insert((3, 4), "carol".into());
        }
        (svc, transfers)
    }

    /// A session teardown must clear the CID from BOTH sides of the key: entries
    /// where it is the local session, and entries where another session is
    /// holding a request from it.
    #[test]
    fn session_teardown_prunes_both_sides_and_spares_others() {
        let (svc, _transfers) = seeded();
        let pruned = svc.prune_cid_scoped_state(1, None);
        assert_eq!(pruned.pending_registrations, 2, "both (1,2) and (3,1)");
        assert_eq!(pruned.pending_connects, 1);
        assert_eq!(pruned.cached_usernames, 1);

        assert_eq!(svc.pending_peer_registrations.read().len(), 1);
        assert!(svc.pending_peer_registrations.read().contains_key(&(3, 4)));
        assert!(svc.peer_username_cache.read().contains_key(&(3, 4)));
    }

    /// A P2P-only disconnect leaves the session alive, so pruning by CID would
    /// discard live requests from unrelated peers. Only the pair goes.
    #[test]
    fn p2p_teardown_prunes_only_that_pair() {
        let (svc, _transfers) = seeded();
        let pruned = svc.prune_cid_scoped_state(1, Some(2));
        assert_eq!(pruned.pending_registrations, 1);
        assert_eq!(pruned.total(), 3, "one entry per map for the (1,2) pair");

        let regs = svc.pending_peer_registrations.read();
        assert!(
            regs.contains_key(&(3, 1)),
            "1's request from 3 is untouched"
        );
        assert!(regs.contains_key(&(3, 4)), "unrelated pair untouched");
    }

    /// The request of the next link is not the ended link's; its own is.
    #[test]
    fn an_ended_link_takes_its_own_request_and_leaves_the_next_ones() {
        let before = Instant::now();
        let (svc, _transfers) = seeded();
        let kept = svc.prune_cid_scoped_state_of_ended_link(1, 2, Some(before));
        assert_eq!((kept.pending_connects, kept.total()), (0, 2));
        let later = Instant::now() + std::time::Duration::from_secs(1);
        let own = svc.prune_cid_scoped_state_of_ended_link(1, 2, Some(later));
        assert_eq!(own.pending_connects, 1);
        assert_eq!(svc.pending_peer_connects.read().len(), 1, "3's stays");
    }

    /// The leak this exists to close: an ignored peer request outlives the
    /// session, and outlived even deregistration.
    #[test]
    fn nothing_survives_a_deregistration() {
        let (svc, _transfers) = seeded();
        svc.prune_cid_scoped_state(1, None);
        svc.prune_cid_scoped_state(3, None);
        svc.prune_cid_scoped_state(4, None);
        assert_eq!(svc.pending_peer_registrations.read().len(), 0);
        assert_eq!(svc.pending_peer_connects.read().len(), 0);
        assert_eq!(svc.peer_username_cache.read().len(), 0);
    }
}
