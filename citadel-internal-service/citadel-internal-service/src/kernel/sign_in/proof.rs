//! Whether a window proves it may have a session that is already open: what `AttachSession`
//! and the live branch of `Connect` ask before they hand one over.
//!
//! A password the agent recorded (kernel/credential_fingerprint.rs) is compared here. One it
//! did not is for the SERVER to judge: a session a security key helped open records none, and
//! a password changed on another device leaves an old one behind. The server is asked with a
//! step-up on the session itself, which proves exactly the factors the account's policy asks
//! for now, changes nothing (it lists the account's credentials), and counts as a sign-in
//! attempt, so guesses are throttled. A key it asks for is asked of this window alone.
//!
//! Only a full session is asked about. The server challenges a recovery session for nothing,
//! so there its yes would admit any password. Its window types the phrase again, which is
//! compared with the one the session was opened with, a few times a minute.
//!
//! A password is recorded only when the server checked it and it alone signs the account in.
//! Under a key-only policy the server never looks at the password typed beside the key.

use super::factors::{self, Offer};
use super::key_relay::Asker;
use crate::kernel::credential_fingerprint;
use crate::kernel::reconnect::heal::Heal;
use crate::kernel::reconnect::LinkState;
use crate::kernel::resume::wall_clock_ms;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_io::ErrorCode;
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{
    CitadelClientServerConnection, NetworkError, Ratchet, SecBuffer, SessionScope,
    SignInManagementExt, SignInManagementOp, SignInManagementOutcome, SignInPolicy,
};
use std::sync::Arc;
use uuid::Uuid;

#[path = "proof_answer.rs"]
mod answer;
#[cfg(test)]
#[path = "proof_tests.rs"]
mod tests;

use answer::{server_answer, Unjudged};

/// What a window offers for a session that is already open.
pub(crate) struct Presented {
    pub password: Option<SecBuffer>,
    /// Whether the window can answer a key challenge.
    pub security_key: bool,
    /// The recovery phrase, hashed (`credential_fingerprint::of_phrase`).
    pub phrase: Option<Vec<u8>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Verdict {
    Proven,
    /// Wrong, or one attempt too many: the server does not say which.
    Refused,
    /// The account asks for a security key, and the window cannot answer one.
    KeyNeeded,
    /// Nobody judged it, so it is neither right nor wrong; why, in words for the user.
    Unchecked(String),
}

pub(crate) const KEY_NEEDED: &str = "This account also asks for a security key, and this window \
     did not offer one. Reload this page and try again, or use a browser that supports security keys";
const LINK_DOWN: &str = "The password could not be checked: this account is reconnecting to its \
     server. Try again when it is connected";
const RECOVERY_DOWN: &str = "This account's recovery lost its connection to the server. Try again \
     in a moment";
const TOO_MANY: &str = "Too many wrong tries for this account. Try again in a minute";
const NO_ANSWER: &str = "The password could not be checked: the server did not answer. Try again \
     in a moment";
const CONSOLE: &str = "This session is recovering the account. Finish in the window that opened it";

/// What the agent holds about the session, read in one go.
struct Held<R: Ratchet> {
    username: String,
    recorded: Option<Vec<u8>>,
    scope: SessionScope,
    opened_by: Option<Vec<u8>>,
    link: LinkState,
    heal: Heal,
    handle: Arc<CitadelClientServerConnection<R>>,
}

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Whether `presented`, from the window `window` under `request_id`, opens session `cid`.
    /// `None` when the agent holds no such session.
    pub(crate) async fn judge(
        &self,
        cid: u64,
        window: Uuid,
        request_id: Uuid,
        presented: Presented,
    ) -> Option<Verdict> {
        let held = self
            .server_connection_map
            .read()
            .get(&cid)
            .map(|conn| Held {
                username: conn.username.clone(),
                recorded: conn.credential_fingerprint.clone(),
                scope: conn.sign_in.scope,
                opened_by: conn.sign_in.opened_by.clone(),
                link: conn.link,
                heal: conn.heal.clone(),
                handle: conn.sign_in.handle.clone(),
            })?;
        if let (SessionScope::Recovery, Some(phrase)) = (held.scope, &presented.phrase) {
            return Some(self.judge_phrase(cid, &held, phrase));
        }
        // Derived with no lock held: it awaits the account manager.
        let typed = match presented.password.clone() {
            Some(password) => {
                credential_fingerprint::derive(self.remote(), &held.username, password).await
            }
            None => None,
        };
        let now = wall_clock_ms();
        let compares = self.local_attempts.may(cid, now);
        if compares && credential_fingerprint::matches(held.recorded.as_ref(), typed.as_ref()) {
            return Some(Verdict::Proven);
        }
        if presented.password.is_none() && !presented.security_key {
            return Some(Verdict::Refused);
        }
        let recorded = held.recorded.is_some();
        if held.scope != SessionScope::Full {
            return Some(Verdict::Unchecked(CONSOLE.into()));
        }
        if held.link != LinkState::Up || held.heal.is_on() {
            // Nobody else counts these.
            if recorded && presented.password.is_some() {
                if !compares {
                    return Some(Verdict::Unchecked(TOO_MANY.into()));
                }
                self.local_attempts.wrong(cid, now);
            }
            return Some(unjudged(recorded, LINK_DOWN.into()));
        }
        let asker = Asker {
            // Never the session's own windows: the person at the keyboard is at this one.
            audience: vec![window],
            cid: 0,
            request_id,
        };
        let judged = self
            .ask_server(&held.handle, &held.heal, asker, presented)
            .await;
        let verdict = match judged {
            Ok(Judged { password_alone }) => {
                if password_alone {
                    self.record(cid, &held.handle, typed);
                }
                info!(target: "citadel", "[SignIn] The server accepted a window's proof for session {cid}");
                Verdict::Proven
            }
            Err(Unjudged::Refused(err)) => verdict_of(err, recorded),
            Err(Unjudged::NoAnswer) => unjudged(recorded, NO_ANSWER.into()),
            Err(Unjudged::LinkDown) => unjudged(recorded, LINK_DOWN.into()),
        };
        if verdict != Verdict::Proven {
            warn!(target: "citadel", "[SignIn] A window's proof for session {cid} was not accepted: {}", verdict.name());
        }
        Some(verdict)
    }

    /// The phrase a recovery session's window typed again. The server is not asked: that would
    /// open a second recovery.
    fn judge_phrase(&self, cid: u64, held: &Held<R>, phrase: &Vec<u8>) -> Verdict {
        if held.link != LinkState::Up {
            return Verdict::Unchecked(RECOVERY_DOWN.into());
        }
        let now = wall_clock_ms();
        if !self.local_attempts.may(cid, now) {
            return Verdict::Unchecked(TOO_MANY.into());
        }
        if credential_fingerprint::matches(held.opened_by.as_ref(), Some(phrase)) {
            return Verdict::Proven;
        }
        self.local_attempts.wrong(cid, now);
        warn!(target: "citadel", "[SignIn] A window's recovery phrase is not the one session {cid} was opened with");
        Verdict::Refused
    }

    async fn ask_server(
        &self,
        handle: &CitadelClientServerConnection<R>,
        heal: &Heal,
        asker: Asker,
        presented: Presented,
    ) -> Result<Judged, Unjudged> {
        let offer = Offer {
            password: presented.password,
            security_key: presented.security_key,
            recovery_phrase: None,
            admission: None,
            resume_lifetime_s: None,
            device: None,
        };
        let (factors, underway) = factors::begin(
            &self.key_challenges,
            &self.tx_to_localhost_clients,
            asker,
            offer,
        );
        let step_up = handle.change_sign_in(SignInManagementOp::ListCredentials, None, factors);
        let listed = server_answer(heal, step_up, || underway.key_asked()).await?;
        let under_password = matches!(
            listed.outcome,
            SignInManagementOutcome::Credentials {
                policy: SignInPolicy::Password,
                ..
            }
        );
        // A key that was asked for means the policy was another when the proof was made.
        let password_alone = under_password && !underway.key_asked();
        Ok(Judged { password_alone })
    }

    /// Records `typed`, which the server just accepted alone, on the session it was judged
    /// for: the next window is compared here, without a round trip.
    fn record(
        &self,
        cid: u64,
        judged_on: &Arc<CitadelClientServerConnection<R>>,
        typed: Option<Vec<u8>>,
    ) {
        if let Some(conn) = self.server_connection_map.write().get_mut(&cid) {
            if typed.is_some() && Arc::ptr_eq(&conn.sign_in.handle, judged_on) {
                conn.credential_fingerprint = typed;
            }
        }
    }
}

struct Judged {
    password_alone: bool,
}

/// Nothing from the server: a password other than the recorded one is refused as it always
/// was, and one with nothing to compare it with was not checked.
fn unjudged(recorded: bool, why: String) -> Verdict {
    if recorded {
        Verdict::Refused
    } else {
        Verdict::Unchecked(why)
    }
}

/// What a step-up's error says about the proof. The SDK carries a server's refusal as the
/// text of the server's own error.
fn verdict_of(err: NetworkError, recorded: bool) -> Verdict {
    let failed = citadel_io::error!(ErrorCode::PqSignInFailed).into_string();
    let code = err.code;
    let text = err.into_string();
    match code {
        ErrorCode::PqSignInFailed => Verdict::Refused,
        ErrorCode::PqSignInPolicy if text.contains(&failed) => Verdict::Refused,
        ErrorCode::PqSignInFactorMissing => Verdict::KeyNeeded,
        // The key, or the person at it, declined: the message is written for them.
        ErrorCode::PqSignInSecurityKey => Verdict::Unchecked(text),
        _ => unjudged(recorded, NO_ANSWER.into()),
    }
}

impl Verdict {
    fn name(&self) -> &'static str {
        match self {
            Verdict::Proven => "proven",
            Verdict::Refused => "refused",
            Verdict::KeyNeeded => "a security key is needed",
            Verdict::Unchecked(_) => "not checked",
        }
    }
}
