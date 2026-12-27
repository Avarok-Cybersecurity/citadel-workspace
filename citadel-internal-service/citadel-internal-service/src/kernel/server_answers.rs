//! Whether a sign-in's end shows that the workspace server was there to answer it: what a page is
//! told while the kill switch blocks the computer and no account is signed in (vpn/block.rs).

use super::reconnect::policy::{self, FailureKind};
use super::CitadelWorkspaceService;
use citadel_io::ErrorCode;
use citadel_sdk::prelude::NetworkError;

impl<T, R: citadel_sdk::prelude::Ratchet> CitadelWorkspaceService<T, R> {
    /// Hands on how a sign-in to a workspace server ended, once it is noted whether one answered.
    pub(crate) fn server_dialled<O>(
        &self,
        ended: Result<O, NetworkError>,
    ) -> Result<O, NetworkError> {
        #[cfg(feature = "vpn")]
        match &ended {
            Ok(_) => self.vpn_block.dialled(true),
            Err(why) if never_dialled(why.code()) => {}
            Err(why) => self
                .vpn_block
                .dialled(answered(why.code(), &why.to_string())),
        }
        ended
    }
}

/// Refused on this side before anything was sent.
#[cfg_attr(not(feature = "vpn"), allow(dead_code))]
fn never_dialled(code: ErrorCode) -> bool {
    matches!(
        code,
        ErrorCode::NoWebEndpoint | ErrorCode::ResumeCredentialExpired
    )
}

/// Whether a failed sign-in failed on the server's word.
#[cfg_attr(not(feature = "vpn"), allow(dead_code))]
fn answered(code: ErrorCode, message: &str) -> bool {
    let kind = policy::classify(code, message);
    code == ErrorCode::RemoteConnectFailed || kind != FailureKind::Transient
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Control: count every failure as no answer, and a wrong password reads as an unreachable
    /// workspace.
    #[test]
    fn a_refusal_is_an_answer_and_a_timeout_is_none() {
        let refused = citadel_io::error!(ErrorCode::PqSignInFailed);
        assert!(answered(refused.code(), &refused.to_string()));
        assert!(answered(ErrorCode::RemoteConnectFailed, "anything it says"));
        let silent = NetworkError::timeout(5);
        assert!(!answered(silent.code(), &silent.to_string()));
        assert!(!never_dialled(silent.code()));
        assert!(never_dialled(ErrorCode::NoWebEndpoint));
    }
}
