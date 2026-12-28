//! A managed server's v3 resume state across a session's life: the challenge its SUCCESS issues,
//! the key its client registers, the drop that starts its grace, and its end.

use super::admission::{FirstUnknown, ResumeKey};
use super::chain::Challenge;
use super::given_up::{named_to, GivenUp};
use super::wire::ResumptionChallenge;
use crate::constants::{protocol_version_at_least, RESUME_V3_SINCE};
use crate::proto::link::Millis;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::session_manager::CitadelSessionManager;
use crate::proto::session_map::SessionKey;
use crate::proto::session_resume::{random_bytes, ResumeToken};
use citadel_crypt::ratchets::Ratchet;

impl<R: Ratchet, T: PlatformOps> CitadelSessionManager<R, T> {
    /// At a SUCCESS: the first challenge of `key`'s session, admitted with `token` when the
    /// server's latest ratchet version was `latest`. Issued only by a managed server that names
    /// its identity, to a client at or after `RESUME_V3_SINCE`.
    pub(crate) fn issue_resumption(
        &self,
        key: SessionKey,
        token: ResumeToken,
        latest: u32,
        client_version: Option<u32>,
        names_its_identity: bool,
    ) -> Option<ResumptionChallenge> {
        if !names_its_identity || !protocol_version_at_least(client_version, RESUME_V3_SINCE) {
            return None;
        }
        let now = self.link_mode().managed()?.clock().now();
        let c0 = Challenge(random_bytes());
        let first_unknown = match named_to(client_version) {
            true => FirstUnknown::Theft,
            false => FirstUnknown::Warning,
        };
        inner_mut!(self).resume_holds.as_mut()?.issue(
            key.into(),
            token,
            c0,
            latest,
            now,
            first_unknown,
        );
        Some(ResumptionChallenge { c0: c0.0 })
    }

    pub(crate) fn register_resume_key(
        &self,
        key: &SessionKey,
        token: &ResumeToken,
        resume_key: ResumeKey,
    ) -> bool {
        inner_mut!(self)
            .resume_holds
            .as_mut()
            .is_some_and(|holds| holds.register_key(&(*key).into(), token, resume_key))
    }

    /// Whether `key`'s session registered a resume key: then it resumes only by v3, and a v2
    /// reattach is a downgrade (WIRE.md §6).
    pub(crate) fn resumes_only_by_v3(&self, key: &SessionKey) -> bool {
        inner!(self)
            .resume_holds
            .as_ref()
            .is_some_and(|holds| holds.has_key(&(*key).into()))
    }

    /// A rekey landed at `latest`: `key`'s session's next link, if one may be issued now.
    pub(crate) fn rotate_resumption(
        &self,
        key: &SessionKey,
        token: &ResumeToken,
        latest: u32,
        derive: impl FnOnce(u64, &Challenge) -> Challenge,
    ) -> Option<u64> {
        let now = self.link_mode().managed()?.clock().now();
        inner_mut!(self)
            .resume_holds
            .as_mut()?
            .rotate(&(*key).into(), token, (latest, now), derive)
    }

    /// The client applied link `n`: its predecessor retires. `named` is what its acknowledgement
    /// names, and the ratchet version it was sealed under.
    pub(crate) fn resume_acknowledged(
        &self,
        key: &SessionKey,
        token: &ResumeToken,
        n: u64,
        named: (&GivenUp, u32),
    ) {
        if let Some(holds) = inner_mut!(self).resume_holds.as_mut() {
            holds.acknowledged(&(*key).into(), token, n, named);
        }
    }

    pub(crate) fn resume_dropped(&self, key: &SessionKey, token: &ResumeToken, now: Millis) {
        if let Some(holds) = inner_mut!(self).resume_holds.as_mut() {
            holds.dropped(&(*key).into(), token, now);
        }
    }

    pub(crate) fn resume_released(&self, key: &SessionKey, token: &ResumeToken) {
        if let Some(holds) = inner_mut!(self).resume_holds.as_mut() {
            holds.release(&(*key).into(), token);
        }
    }
}
