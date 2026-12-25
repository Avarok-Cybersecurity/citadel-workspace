//! Whose local connections the agent takes: `--connection-owner`.

use super::OwnerCheck;

pub const CONNECTION_OWNER_ENV: &str = "INTERNAL_SERVICE_CONNECTION_OWNER";
pub const CONNECTION_OWNER_FLAG: &str = "--connection-owner";
const ANY_USER: &str = "any-user";
pub(super) const SAME_USER_STRICT: &str = "same-user-strict";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ConnectionOwner {
    /// Programs of the user running the agent. What an agent told nothing does.
    SameUser,
    /// The same, and on macOS a UDP caller only by its connection, which Firefox's and Safari's
    /// sockets do not show: their pages then use the wss bridge.
    SameUserStrict,
    /// Every user of the computer: the agent in a container behind its own page, whose proxy
    /// runs as another user or on another network. Origin and Host are checked as ever.
    AnyUser,
}

impl ConnectionOwner {
    /// Env over CLI, as for the agent's other settings; empty is unset. Any value but the one
    /// there is stops the start, so a misspelling never decides who may connect.
    pub fn resolve(env: Option<&str>, cli: Option<&str>) -> Result<Self, String> {
        let given = env
            .filter(|s| !s.is_empty())
            .or(cli.filter(|s| !s.is_empty()));
        match given {
            None => Ok(Self::SameUser),
            Some(ANY_USER) => Ok(Self::AnyUser),
            Some(SAME_USER_STRICT) => Ok(Self::SameUserStrict),
            Some(other) => Err(format!(
                "{CONNECTION_OWNER_FLAG} (or {CONNECTION_OWNER_ENV}) is \"{other}\", not \
                 \"{SAME_USER_STRICT}\" or \"{ANY_USER}\"; leave it out to take connections from this \
                 user's programs only."
            )),
        }
    }

    pub fn check(self) -> std::io::Result<OwnerCheck> {
        match self {
            Self::SameUser => OwnerCheck::same_user(),
            Self::SameUserStrict => OwnerCheck::same_user_strict(),
            Self::AnyUser => {
                log::warn!(target: super::OWNER_LOG_TARGET,
                    "Taking local connections from every user of this computer ({ANY_USER}). For an \
                     agent in a container behind its own page only.");
                Ok(OwnerCheck::any_user())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unset_is_the_same_user_and_never_anything_wider() {
        for (env, cli) in [
            (None, None),
            (Some(""), None),
            (None, Some("")),
            (Some(""), Some("")),
        ] {
            assert_eq!(
                ConnectionOwner::resolve(env, cli),
                Ok(ConnectionOwner::SameUser)
            );
        }
    }

    #[test]
    fn only_the_exact_word_widens_it() {
        assert_eq!(
            ConnectionOwner::resolve(None, Some(ANY_USER)),
            Ok(ConnectionOwner::AnyUser)
        );
        assert_eq!(
            ConnectionOwner::resolve(Some(SAME_USER_STRICT), Some(ANY_USER)),
            Ok(ConnectionOwner::SameUserStrict)
        );
        for wrong in [
            "any",
            "ANY-USER",
            "any-user ",
            "*",
            "same-user",
            "strict",
            "true",
        ] {
            let refused = ConnectionOwner::resolve(Some(wrong), Some(ANY_USER)).unwrap_err();
            assert!(refused.contains(CONNECTION_OWNER_ENV), "{refused}");
        }
    }

    /// The two that ask do so where there is a lookup, and only there.
    #[test]
    fn only_a_check_that_asks_says_so() {
        let there_is_a_lookup = cfg!(any(target_os = "linux", target_os = "macos"));
        for (choice, asks) in [
            (ConnectionOwner::SameUser, there_is_a_lookup),
            (ConnectionOwner::SameUserStrict, there_is_a_lookup),
            (ConnectionOwner::AnyUser, false),
        ] {
            assert_eq!(
                choice.check().unwrap().asks_the_system(),
                asks,
                "{choice:?}"
            );
        }
    }
}
