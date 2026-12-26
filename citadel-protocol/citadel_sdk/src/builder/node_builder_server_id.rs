//! The identity a server resumes sessions under (reattach v3, Q7): required on a managed server,
//! with no default (PCND); a legacy server may name it too, and a peer may not, since a client
//! learns its server's at connect. The server tells each client at connect; the client keeps it
//! with its session, and every resume proof is bound to it.

use super::NodeBuilder;
use crate::prelude::{LinkManagerMode, NodeType, PlatformOps, Ratchet, ServerId};
use citadel_io::ErrorCode;

impl<R: Ratchet, T: PlatformOps> NodeBuilder<R, T> {
    /// The digest of this server's long-term identity key (a workspace server's ML-DSA-65 key:
    /// `citadel_identity::server_id`). Required on a managed server.
    pub fn with_server_id(&mut self, server_id: ServerId) -> &mut Self {
        let mut server_only_settings = self.local_only_server_settings.clone().unwrap_or_default();
        server_only_settings.server_id = Some(server_id);
        self.local_only_server_settings = Some(server_only_settings);
        self
    }
}

pub(super) fn check_server_id(
    node_type: Option<&NodeType>,
    link_mode: &LinkManagerMode,
    server_id: Option<ServerId>,
) -> Result<(), citadel_io::NetworkError> {
    let is_server = matches!(node_type, Some(NodeType::Server(_)));
    let managed = link_mode.managed().is_some();
    match (is_server, managed, server_id) {
        (true, true, None) => Err(citadel_io::error!(ErrorCode::NodeServerIdMissing)),
        (false, _, Some(_)) => Err(citadel_io::error!(ErrorCode::NodeServerIdNotServer)),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    //! Controls: let `check_server_id` accept anything → the first and third assertions fail.
    use super::*;
    use crate::prelude::{ManagedLinks, RuntimeClock, PRODUCTION_LINK_POLICY};
    use std::sync::Arc;

    fn managed() -> LinkManagerMode {
        let links = ManagedLinks::new(Arc::new(RuntimeClock::new()), PRODUCTION_LINK_POLICY);
        LinkManagerMode::Managed(links.unwrap())
    }

    #[test]
    fn a_managed_server_needs_a_server_id_and_a_peer_takes_none() {
        let server = NodeType::server("127.0.0.1:0").unwrap();
        let id = Some(ServerId::new([3; 32]));
        let code = |result: Result<(), citadel_io::NetworkError>| result.err().map(|e| e.code);
        let missing = check_server_id(Some(&server), &managed(), None);
        assert_eq!(code(missing), Some(ErrorCode::NodeServerIdMissing));
        assert!(check_server_id(Some(&server), &managed(), id).is_ok());
        let on_a_peer = check_server_id(Some(&NodeType::Peer), &managed(), id);
        assert_eq!(code(on_a_peer), Some(ErrorCode::NodeServerIdNotServer));
        assert!(check_server_id(Some(&server), &LinkManagerMode::Legacy, id).is_ok());
        assert!(check_server_id(Some(&server), &LinkManagerMode::Legacy, None).is_ok());
        assert!(check_server_id(Some(&NodeType::Peer), &managed(), None).is_ok());
    }
}
