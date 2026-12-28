//! `GetNetworkTopology`, `PinPath` and `UnpinPath`: the session's network view and its path pins.

use crate::kernel::requests::HandledRequestResult;
use crate::kernel::topology::emit::unix_ms;
use crate::kernel::topology::map;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    GetNetworkTopologyFailure, GetNetworkTopologySuccess, InternalServiceRequest,
    InternalServiceResponse, PathCategory, PinPathFailure, PinPathSuccess, TrafficClassReport,
    UnpinPathFailure, UnpinPathSuccess,
};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    if let InternalServiceRequest::GetNetworkTopology { cid, .. } = request {
        // The view labels peers from the name cache, which a restart empties.
        let peers: Vec<u64> = this
            .peer_paths
            .cells_of(cid)
            .into_iter()
            .map(|(p, _)| p)
            .collect();
        crate::kernel::notices::names::remember_all(this, cid, &peers).await;
    }
    let response = match answer(this, &request) {
        Ok(response) => response,
        Err(message) => refusal(&request, message)?,
    };
    Some(HandledRequestResult { response, uuid })
}

fn answer<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    request: &InternalServiceRequest,
) -> Result<InternalServiceResponse, &'static str> {
    let topology = &this.peer_paths.topology;
    match *request {
        InternalServiceRequest::GetNetworkTopology {
            request_id,
            cid,
            once,
        } => {
            let sources = this.topology_sources();
            let (built, selections) = sources.snapshot(cid, unix_ms()).ok_or(NO_SESSION)?;
            if once != Some(true) {
                sources.ensure_emitter(cid, &built);
            }
            Ok(InternalServiceResponse::GetNetworkTopologySuccess(
                GetNetworkTopologySuccess {
                    cid,
                    topology: built.topology,
                    selections,
                    request_id: Some(request_id),
                },
            ))
        }
        InternalServiceRequest::PinPath {
            request_id,
            cid,
            peer_cid,
            traffic_class,
            path,
        } => {
            has_session(this, cid)?;
            pinnable(traffic_class, path)?;
            topology.pin(cid, peer_cid, traffic_class, Some(path));
            if let Some(cell) = this.peer_paths.cell(cid, peer_cid) {
                cell.pin_path(map::traffic(traffic_class), Some(map::ranked(path)));
            }
            topology.wake(cid);
            Ok(InternalServiceResponse::PinPathSuccess(PinPathSuccess {
                cid,
                peer_cid,
                traffic_class,
                path,
                request_id: Some(request_id),
            }))
        }
        InternalServiceRequest::UnpinPath {
            request_id,
            cid,
            peer_cid,
            traffic_class,
        } => {
            has_session(this, cid)?;
            topology.pin(cid, peer_cid, traffic_class, None);
            if let Some(cell) = this.peer_paths.cell(cid, peer_cid) {
                cell.pin_path(map::traffic(traffic_class), None);
            }
            topology.wake(cid);
            Ok(InternalServiceResponse::UnpinPathSuccess(
                UnpinPathSuccess {
                    cid,
                    peer_cid,
                    traffic_class,
                    request_id: Some(request_id),
                },
            ))
        }
        _ => Err("not a network-view request"),
    }
}

const NO_SESSION: &str = "no such session";

fn has_session<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> Result<(), &'static str> {
    this.server_connection_map
        .read()
        .contains_key(&cid)
        .then_some(())
        .ok_or(NO_SESSION)
}

/// Whether `path` can carry `class` at all: a pin to a path that never could is refused, rather
/// than held as a warning forever. Media rides datagrams, which the server relay does not carry,
/// and no volunteer path exists yet.
pub(crate) fn pinnable(class: TrafficClassReport, path: PathCategory) -> Result<(), &'static str> {
    match (class, path) {
        (_, PathCategory::Volunteer) => Err("no volunteer paths exist yet"),
        (TrafficClassReport::Unreliable, PathCategory::ServerRelay) => {
            Err("media cannot ride the server relay")
        }
        _ => Ok(()),
    }
}

/// The failure answer for one of these requests, for a gate that refuses it.
pub fn refusal(request: &InternalServiceRequest, message: &str) -> Option<InternalServiceResponse> {
    let message = message.to_string();
    Some(match *request {
        InternalServiceRequest::GetNetworkTopology {
            request_id, cid, ..
        } => InternalServiceResponse::GetNetworkTopologyFailure(GetNetworkTopologyFailure {
            cid,
            message,
            request_id: Some(request_id),
        }),
        InternalServiceRequest::PinPath {
            request_id, cid, ..
        } => InternalServiceResponse::PinPathFailure(PinPathFailure {
            cid,
            message,
            request_id: Some(request_id),
        }),
        InternalServiceRequest::UnpinPath {
            request_id, cid, ..
        } => InternalServiceResponse::UnpinPathFailure(UnpinPathFailure {
            cid,
            message,
            request_id: Some(request_id),
        }),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pin_to_a_path_that_cannot_carry_the_class_is_refused() {
        use PathCategory::*;
        use TrafficClassReport::*;
        assert!(pinnable(Unreliable, ServerRelay).is_err());
        assert!(pinnable(Reliable, Volunteer).is_err() && pinnable(Unreliable, Volunteer).is_err());
        // Control: every other pairing is held.
        for path in [Direct, OwnedRelay, CloudflareTurn] {
            assert!(pinnable(Unreliable, path).is_ok() && pinnable(Reliable, path).is_ok());
        }
        assert!(pinnable(Reliable, ServerRelay).is_ok());
    }
}
