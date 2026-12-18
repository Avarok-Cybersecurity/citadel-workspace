//! A node's wire form: its coordinate and metadata flattened into one object.
//!
//! `#[serde(flatten)]` would write that shape through `serialize_map`, which the agent's TCP
//! codec (bincode2) refuses for want of a length, and which serde-wasm-bindgen turns into a JS
//! `Map` instead of an object. So the flat form is spelled out as plain structs, which every
//! format the agent speaks writes as an object (or, in bincode, as fields in order). Both
//! conversions destructure exhaustively: a field added to [`NodeMetadata`] does not compile until
//! it is added here too.

use serde::{Deserialize, Deserializer, Serialize, Serializer};

use super::{
    Coordinate, NatBehaviour, NetworkEdge, NetworkTopologicalNode, NodeKind, NodeMetadata,
    NodeNatClass, NodeOperator, NodePlatform, NodePresence, PeerPathSummary,
    WebTransportCapability,
};

#[derive(Serialize)]
struct FlatRef<'a, W> {
    x: u16,
    y: u16,
    z: u16,
    inbound_edges: &'a [NetworkEdge<W>],
    outbound_edges: &'a [NetworkEdge<W>],
    kind: NodeKind,
    label: &'a str,
    cid: Option<u64>,
    platform: Option<NodePlatform>,
    nat: Option<NodeNatClass>,
    nat_behaviour: NatBehaviour,
    region: Option<&'a str>,
    operator: Option<NodeOperator>,
    presence: NodePresence,
    peer_path: Option<&'a PeerPathSummary>,
    country: Option<&'a str>,
    relay_address: Option<&'a str>,
    relay_ips: Option<&'a [String]>,
    web_transport: Option<&'a WebTransportCapability>,
}

#[derive(Deserialize)]
struct Flat<W> {
    x: u16,
    y: u16,
    z: u16,
    inbound_edges: Vec<NetworkEdge<W>>,
    outbound_edges: Vec<NetworkEdge<W>>,
    kind: NodeKind,
    label: String,
    #[serde(default)]
    cid: Option<u64>,
    #[serde(default)]
    platform: Option<NodePlatform>,
    #[serde(default)]
    nat: Option<NodeNatClass>,
    nat_behaviour: NatBehaviour,
    #[serde(default)]
    region: Option<String>,
    #[serde(default)]
    operator: Option<NodeOperator>,
    presence: NodePresence,
    #[serde(default)]
    peer_path: Option<PeerPathSummary>,
    #[serde(default)]
    country: Option<String>,
    #[serde(default)]
    relay_address: Option<String>,
    #[serde(default)]
    relay_ips: Option<Vec<String>>,
    web_transport: Option<WebTransportCapability>,
}

impl<W: Serialize> Serialize for NetworkTopologicalNode<W> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let NetworkTopologicalNode {
            point: Coordinate { x, y, z },
            inbound_edges,
            outbound_edges,
            metadata:
                NodeMetadata {
                    kind,
                    label,
                    cid,
                    platform,
                    nat,
                    nat_behaviour,
                    region,
                    operator,
                    presence,
                    peer_path,
                    country,
                    relay_address,
                    relay_ips,
                    web_transport,
                },
        } = self;
        FlatRef {
            x: *x,
            y: *y,
            z: *z,
            inbound_edges,
            outbound_edges,
            kind: *kind,
            label,
            cid: *cid,
            platform: *platform,
            nat: *nat,
            nat_behaviour: *nat_behaviour,
            region: region.as_deref(),
            operator: *operator,
            presence: *presence,
            peer_path: peer_path.as_ref(),
            country: country.as_deref(),
            relay_address: relay_address.as_deref(),
            relay_ips: relay_ips.as_deref(),
            web_transport: web_transport.as_ref(),
        }
        .serialize(serializer)
    }
}

impl<'de, W: Deserialize<'de>> Deserialize<'de> for NetworkTopologicalNode<W> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let Flat {
            x,
            y,
            z,
            inbound_edges,
            outbound_edges,
            kind,
            label,
            cid,
            platform,
            nat,
            nat_behaviour,
            region,
            operator,
            presence,
            peer_path,
            country,
            relay_address,
            relay_ips,
            web_transport,
        } = Flat::deserialize(deserializer)?;
        Ok(NetworkTopologicalNode {
            point: Coordinate { x, y, z },
            inbound_edges,
            outbound_edges,
            metadata: NodeMetadata {
                kind,
                label,
                cid,
                platform,
                nat,
                nat_behaviour,
                region,
                operator,
                presence,
                peer_path,
                country,
                relay_address,
                relay_ips,
                web_transport,
            },
        })
    }
}
