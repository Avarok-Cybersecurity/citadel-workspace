//! Client: whether this node's server can be asked which pairs ended (`ENDED_PAIRS_SINCE`).
//! An older server could not decode the question and would drop it unanswered, so it is not
//! asked: the caller is told `None` at once, as from a server that keeps no record.

use crate::constants::{protocol_version_at_least, ENDED_PAIRS_SINCE};

pub(crate) fn server_answers(server_version: Option<u32>) -> bool {
    protocol_version_at_least(server_version, ENDED_PAIRS_SINCE)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::constants::PROTOCOL_VERSION;
    use embedded_semver::Semver;

    #[test]
    fn a_server_of_this_release_is_asked() {
        assert!(server_answers(Some(*PROTOCOL_VERSION)));
    }

    #[test]
    fn a_server_before_it_is_not_asked() {
        assert!(!server_answers(Some(
            Semver::new(0, 12, 16).to_u32().unwrap()
        )));
    }

    #[test]
    fn a_server_whose_version_is_not_known_is_not_asked() {
        assert!(!server_answers(None));
    }
}
