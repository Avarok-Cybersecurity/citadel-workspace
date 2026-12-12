//! What a window offers, as the SDK's `SignInFactors`, and the relay that serves the key
//! challenges they raise for as long as the request runs.

use super::key_relay::{Asker, KeyChallenges, KeyRelay};
use super::Kept;
use crate::kernel::session_route::Clients;
use citadel_sdk::prelude::{
    RecoveryPhrase, ResumeCredential, SecBuffer, SecurityKeyPrf, SessionScope, SignInFactors,
};
use citadel_user::device_roster::DeviceSignIn;
use std::sync::Arc;

/// A sign-in or step-up under way: what its session's scope will be, and the relay serving
/// its key challenges. Dropping it closes them.
pub(crate) struct Underway {
    pub scope: SessionScope,
    relay: Option<KeyRelay>,
}

/// What a window's request offers: a `Connect`'s factors, or a step-up's.
pub(crate) struct Offer {
    pub password: Option<SecBuffer>,
    /// Whether the window can answer a key challenge.
    pub security_key: bool,
    /// The recovery phrase, read and bound to the account's server (`phrase::read`).
    pub recovery_phrase: Option<RecoveryPhrase>,
    /// A fresh sign-in's admission (Turnstile) token. Never logged.
    pub admission: Option<String>,
    /// How long, in seconds, a sign-in asks to stay signed in across dropped links
    /// (kernel/resume). `None` asks for nothing, as every step-up does.
    pub resume_lifetime_s: Option<u32>,
    /// The sign-in key of an account this device enrolled in (kernel/pairing), offered when the
    /// window offers no other factor. Never on a step-up.
    pub device: Option<DeviceSignIn>,
}

/// The factors for the SDK, offering the key channel only when the window can answer it.
pub(crate) fn begin(
    challenges: &Arc<KeyChallenges>,
    clients: &Clients,
    asker: Asker,
    offer: Offer,
) -> (SignInFactors, Underway) {
    let Offer {
        password,
        security_key,
        recovery_phrase,
        admission,
        resume_lifetime_s,
        device,
    } = offer;
    let (security_key, relay) = match security_key {
        true => {
            let (key, relay) = KeyRelay::start(challenges, clients, asker);
            (Some(key), Some(relay))
        }
        false => (None, None),
    };
    let offered = Offered {
        password,
        security_key,
        recovery_phrase,
        device,
    };
    let scope = offered.scope();
    let mut factors = offered.into_factors();
    factors.admission = admission;
    factors.resume_lifetime_s = resume_lifetime_s.map(u64::from);
    (factors, Underway { scope, relay })
}

impl Underway {
    /// Whether the server asked for a touch of the key.
    pub(crate) fn key_asked(&self) -> bool {
        self.relay.as_ref().is_some_and(KeyRelay::asked)
    }

    /// The sign-in succeeded: what it leaves the session (kernel/sign_in/mod.rs). `granted`
    /// is the resume credential the server gave it, if any, and `device` this device's own key.
    pub(crate) fn finish(
        self,
        password: Option<SecBuffer>,
        granted: Option<ResumeCredential>,
        device: Option<DeviceSignIn>,
    ) -> Kept {
        super::kept(self.scope, self.key_asked(), password, granted, device)
    }
}

/// The factors a `Connect` or a step-up offers, before the SDK sees them.
struct Offered {
    pub password: Option<SecBuffer>,
    /// The relay's channel, when the window can answer a key challenge.
    pub security_key: Option<SecurityKeyPrf>,
    pub recovery_phrase: Option<RecoveryPhrase>,
    pub device: Option<DeviceSignIn>,
}

impl Offered {
    /// The scope the session will have. A sign-in with the phrase is a recovery sign-in,
    /// whatever else it offers (the SDK's rule, in `ClientLogin::start`).
    fn scope(&self) -> SessionScope {
        match &self.recovery_phrase {
            None => SessionScope::Full,
            Some(_) => SessionScope::Recovery,
        }
    }

    fn into_factors(self) -> SignInFactors {
        let mut factors = match self.recovery_phrase {
            Some(phrase) => SignInFactors::recovery_phrase(phrase),
            None => SignInFactors::default(),
        };
        factors.password = self.password;
        factors.security_key = self.security_key;
        factors.device = self.device;
        factors
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn offered() -> Offered {
        Offered {
            password: Some(SecBuffer::from("pw")),
            security_key: None,
            recovery_phrase: None,
            device: None,
        }
    }

    fn phrase() -> RecoveryPhrase {
        let seed = citadel_sdk::prelude::RecoverySeed::from_bytes([7; 32]);
        RecoveryPhrase::new(seed, "acme.example").unwrap()
    }

    #[test]
    fn the_phrase_makes_a_recovery_session_and_nothing_else_does() {
        assert_eq!(offered().scope(), SessionScope::Full);
        let with_phrase = Offered {
            recovery_phrase: Some(phrase()),
            ..offered()
        };
        assert_eq!(with_phrase.scope(), SessionScope::Recovery);
    }

    #[test]
    fn the_phrase_is_carried_to_the_sdk() {
        let with_phrase = Offered {
            recovery_phrase: Some(phrase()),
            ..offered()
        };
        assert!(with_phrase.into_factors().recovery_phrase.is_some());
    }

    #[test]
    fn the_password_is_carried_through() {
        let factors = offered().into_factors();
        assert_eq!(factors.password.unwrap().as_ref(), b"pw");
        assert!(factors.security_key.is_none() && factors.recovery_phrase.is_none());
    }

    #[test]
    fn an_enrolled_devices_sign_in_is_carried_to_the_sdk() {
        let device = DeviceSignIn::generate([5; 16]);
        let factors = Offered {
            password: None,
            device: Some(device),
            ..offered()
        }
        .into_factors();
        assert_eq!(factors.device.map(|d| d.device_id), Some([5; 16]));
        assert!(offered().into_factors().device.is_none());
    }
}
