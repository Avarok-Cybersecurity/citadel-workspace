//! The JSON shapes the page sends and reads for `ReceivedFileAction`, by name:
//! the UI is built against these field names.

use crate::{
    InternalServiceRequest, InternalServiceResponse, ObjectId, ReceivedFileActionFailure,
    ReceivedFileActionKind, ReceivedFileActionSuccess, ReceivedFileRefusal,
};
use serde_json::{json, Value};
use std::path::PathBuf;
use uuid::Uuid;

#[test]
fn the_request_is_read_from_the_page_s_shape() {
    let id = Uuid::new_v4();
    let wire = json!({ "ReceivedFileAction": {
        "request_id": id, "cid": 7, "peer_cid": 9,
        "virtual_directory": "/agent/transfers/9/a.pdf", "action": "Reveal"
    }});
    let request: InternalServiceRequest = serde_json::from_value(wire).unwrap();
    let InternalServiceRequest::ReceivedFileAction {
        request_id,
        cid,
        peer_cid,
        virtual_directory,
        action,
        object_id: _,
    } = &request
    else {
        panic!("not a ReceivedFileAction: {request:?}")
    };
    assert_eq!(
        (*request_id, *cid, *peer_cid, virtual_directory, *action),
        (
            id,
            7,
            Some(9),
            &PathBuf::from("/agent/transfers/9/a.pdf"),
            ReceivedFileActionKind::Reveal
        )
    );
    assert_eq!(request.session_cid(), Some(7), "gated by ownership");
}

#[test]
fn every_action_has_its_name_on_the_wire() {
    for (action, name) in [
        (ReceivedFileActionKind::Inspect, "Inspect"),
        (ReceivedFileActionKind::Open, "Open"),
        (ReceivedFileActionKind::Reveal, "Reveal"),
    ] {
        assert_eq!(serde_json::to_value(action).unwrap(), json!(name));
    }
}

#[test]
fn the_success_says_whether_the_file_may_be_opened() {
    let response = InternalServiceResponse::ReceivedFileActionSuccess(ReceivedFileActionSuccess {
        cid: 7,
        request_id: None,
        action: ReceivedFileActionKind::Inspect,
        openable: false,
    });
    let wire: Value = serde_json::to_value(&response).unwrap();
    assert_eq!(
        wire,
        json!({ "ReceivedFileActionSuccess": {
            "cid": 7, "request_id": null, "action": "Inspect", "openable": false
        }})
    );
    assert!(!response.is_error());
}

#[test]
fn the_failure_names_its_refusal_and_is_an_error() {
    let response = InternalServiceResponse::ReceivedFileActionFailure(ReceivedFileActionFailure {
        cid: 7,
        request_id: None,
        action: ReceivedFileActionKind::Open,
        refusal: ReceivedFileRefusal::Executable,
        message: "m".into(),
    });
    let wire: Value = serde_json::to_value(&response).unwrap();
    assert_eq!(
        wire,
        json!({ "ReceivedFileActionFailure": {
            "cid": 7, "request_id": null, "action": "Open", "refusal": "Executable", "message": "m"
        }})
    );
    assert!(response.is_error());
}

#[test]
fn every_refusal_has_its_name_on_the_wire() {
    use ReceivedFileRefusal::*;
    let names = [
        (NotReceived, "NotReceived"),
        (Gone, "Gone"),
        (Replaced, "Replaced"),
        (OutsideTransfers, "OutsideTransfers"),
        (NotAFile, "NotAFile"),
        (Executable, "Executable"),
        (LaunchFailed, "LaunchFailed"),
        (NoFilesystem, "NoFilesystem"),
    ];
    for (refusal, name) in names {
        assert_eq!(serde_json::to_value(refusal).unwrap(), json!(name));
    }
}

const WIRE: &str = r#"{"ReceivedFileAction":{"request_id":"00000000-0000-0000-0000-000000000000","cid":7,"peer_cid":9,"virtual_directory":"/t/9/a.pdf","action":"Open"}}"#;

/// Its number is larger than a JavaScript one, so it is read from text, as it arrives.
#[test]
fn the_page_may_say_which_transfer_brought_the_file() {
    let id = u128::MAX;
    let named = WIRE.replace("}}", &format!(r#","object_id":{id}}}}}"#));
    for (wire, expected) in [(WIRE.to_string(), None), (named, Some(ObjectId(id)))] {
        let request: InternalServiceRequest = serde_json::from_str(&wire).unwrap();
        let InternalServiceRequest::ReceivedFileAction { object_id, .. } = &request else {
            panic!("not a ReceivedFileAction: {request:?}")
        };
        assert_eq!(*object_id, expected);
        // Not every transport names fields, so what is not known is still sent.
        let sent = bincode2::serialize(&request).unwrap();
        let received: InternalServiceRequest = bincode2::deserialize(&sent).unwrap();
        assert_eq!(format!("{received:?}"), format!("{request:?}"));
    }
}
