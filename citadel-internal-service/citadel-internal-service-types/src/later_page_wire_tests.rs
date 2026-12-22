//! A request from a page newer than this agent is still read.
//!
//! A page is served the moment it is released; an installed agent updates when its person lets
//! it. In between, the page sends fields this agent has never heard of. They must be ignored,
//! not refused: a media open that failed to parse would be a call that cannot start, for
//! everyone who has not updated yet. Nothing on `InternalServiceRequest` denies unknown fields,
//! and this pins that for the request a page is about to add fields to.

use crate::{InternalServicePayload, InternalServiceRequest};

const ID: &str = "00000000-0000-0000-0000-000000000001";

#[test]
fn a_media_open_with_fields_this_agent_does_not_know_still_reads() {
    let frame = format!(
        r#"{{"Request":{{"MediaOpen":{{"request_id":"{ID}","cid":7,"peer_cid":9,"take_over":true,"call_id":"c1","from_a_later_page":{{"anything":[1,2]}}}}}}}}"#
    );
    let payload: InternalServicePayload =
        serde_json::from_str(&frame).expect("a later page's media open was refused");
    let InternalServicePayload::Request(InternalServiceRequest::MediaOpen {
        cid, peer_cid, ..
    }) = payload
    else {
        panic!("read as something other than a media open");
    };
    assert_eq!((cid, peer_cid), (7, 9));
}

#[test]
fn a_media_open_missing_a_field_it_needs_is_still_refused() {
    // The control: leniency is about what is extra, not about what is required.
    let frame = format!(r#"{{"Request":{{"MediaOpen":{{"request_id":"{ID}","cid":7}}}}}}"#);
    assert!(serde_json::from_str::<InternalServicePayload>(&frame).is_err());
}
