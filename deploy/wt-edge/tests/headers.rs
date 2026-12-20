//! The edge and the workspace ingress name the forwarded-address headers the same way: the edge
//! sets them (src/upstream.rs), deploy/tenant-worker/control/wt/edge-address.mjs reads them. A rename on one
//! side alone would make the workspace see the edge's address, or refuse every relayed session.

use citadel_wt_edge::upstream::{CLIENT_ADDRESS_HEADER, ID_HEADER, SECRET_HEADER};

#[test]
fn the_worker_reads_the_headers_the_edge_sets() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../tenant-worker/control/wt/edge-address.mjs"
    );
    let ingress = std::fs::read_to_string(path).expect("the Worker's edge-address.mjs");
    for (constant, name) in [
        ("EDGE_CLIENT_ADDRESS_HEADER", CLIENT_ADDRESS_HEADER),
        ("EDGE_SECRET_HEADER", SECRET_HEADER),
        ("EDGE_ID_HEADER", ID_HEADER),
    ] {
        let declaration = format!("export const {constant} = \"{name}\";");
        assert!(
            ingress.contains(&declaration),
            "edge-address.mjs lacks {declaration}"
        );
    }
}
