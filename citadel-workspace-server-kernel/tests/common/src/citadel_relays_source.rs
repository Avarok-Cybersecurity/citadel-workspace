//! A host that offers Citadel's relays: what a kernel built with a relay-credential source has.
//! Its minting is in memory because minting is the host's I/O (the Durable Object).

use crate::member_test_utils::GateKernel;
use crate::workspace_test_utils::create_configured_test_kernel;
use crate::workspace_turn_test_utils::test_server_identity;
use async_trait::async_trait;
use citadel_workspace_server_kernel::kernel::ice_servers::{
    DatagramPairAsk, IceServerGrant, IceServerMember, IceServerSource, IceServersUnavailable,
};
use citadel_workspace_types::datagram_pair::DatagramPairGrant;
use citadel_workspace_types::web_transport_route::WebTransportRoute;
use std::sync::Arc;

/// Mints nothing a test reads: it is there so the kernel knows Citadel's relays are offered.
pub struct CitadelRelaysOffered;

#[async_trait]
impl IceServerSource for CitadelRelaysOffered {
    async fn mint(&self, _: &IceServerMember) -> Result<IceServerGrant, IceServersUnavailable> {
        Err(IceServersUnavailable("not under test".into()))
    }

    async fn web_transport_route(&self, _: &IceServerMember) -> Option<WebTransportRoute> {
        None
    }

    async fn datagram_pair(
        &self,
        _: &DatagramPairAsk,
    ) -> Result<DatagramPairGrant, IceServersUnavailable> {
        Err(IceServersUnavailable("not under test".into()))
    }
}

/// `turn_kernel`, on a host that offers Citadel's relays.
pub async fn turn_kernel_with_citadel_relays() -> Arc<GateKernel> {
    let identity = test_server_identity();
    create_configured_test_kernel(|kernel| {
        kernel.set_server_identity(Some(Arc::new(identity)));
        kernel.set_ice_server_source(Some(Arc::new(CitadelRelaysOffered)));
    })
    .await
}
