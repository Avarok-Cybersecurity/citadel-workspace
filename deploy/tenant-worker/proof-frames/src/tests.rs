use super::*;
use citadel_multipath::path::{Batch, DeviceEntry, DeviceKey, DeviceSet};
use citadel_multipath::plan::Presence;
use citadel_multipath::server::proto::Refusal;

/// Built by hand here only; a script reads its devices from a `Devices` reply.
fn dev(cid: u64) -> DeviceId {
    DeviceId {
        cid: Cid(cid),
        device: [0; 16],
    }
}

fn reply(answer: Result<Answer, Refusal>) -> Vec<u8> {
    ServerFrame::Reply { id: 7, answer }.encode()
}

fn devices_of(dev: DeviceId) -> String {
    let entry = DeviceEntry {
        device: dev,
        key: DeviceKey(vec![1]),
        presence: Presence::Offline,
    };
    let json: Value = serde_json::from_str(
        &read(&reply(Ok(Answer::Devices(DeviceSet(vec![entry]), None)))).expect("reads"),
    )
    .expect("json");
    json["ok"]["devices"][0]
        .as_str()
        .expect("a device")
        .to_string()
}

#[test]
fn a_device_read_from_a_devices_reply_builds_a_deposit_the_server_decodes() {
    let (alice, bob) = (devices_of(dev(1)), devices_of(dev(2)));
    let bytes = deposit(3, &alice, &bob, &"ab".repeat(16), 1, b"hi".to_vec()).expect("builds");
    let Ok(ServerFrame::Request {
        id: 3,
        op: Op::Deposit { to, env, .. },
    }) = ServerFrame::decode(&bytes)
    else {
        panic!("not a deposit request");
    };
    assert_eq!(
        (to, env.header.to_device, env.header.from_device),
        (dev(2), dev(2), dev(1))
    );
    assert_eq!((env.header.seq, env.ct), (Seq(1), b"hi".to_vec()));
}

#[test]
fn a_taken_envelope_reads_back_with_its_cursor_sender_and_body() {
    let header = Header {
        id: MessageId([9; 16]),
        from_device: dev(1),
        to_device: dev(2),
        seq: Seq(4),
        kind: Kind::Data,
        ttl: None,
    };
    let env = SealedEnvelope {
        header,
        ct: vec![0xbe, 0xef],
    };
    let batch = Batch(vec![(Cursor(5), Held::Envelope(env))]);
    let json: Value = serde_json::from_str(&read(&reply(Ok(Answer::Taken(batch)))).expect("reads"))
        .expect("json");
    let item = &json["ok"]["taken"][0];
    assert_eq!(
        (
            item["cursor"].as_u64(),
            item["ct"].as_str(),
            item["seq"].as_u64()
        ),
        (Some(5), Some("beef"), Some(4))
    );
    assert_eq!(item["from"].as_str(), Some(devices_of(dev(1)).as_str()));
}

#[test]
fn a_refusal_reads_as_refused_and_not_as_ok() {
    let json: Value =
        serde_json::from_str(&read(&reply(Err(Refusal::NotYours))).expect("reads")).expect("json");
    assert_eq!(
        (json["id"].as_u64(), json["refused"].as_str()),
        (Some(7), Some("NotYours"))
    );
    assert!(json.get("ok").is_none());
}

#[test]
fn malformed_input_is_an_error_not_a_frame() {
    assert!(read(b"{\"json\":1}").is_err());
    assert!(deposit(1, "zz", "00", &"00".repeat(16), 1, vec![]).is_err());
    let d = devices_of(dev(1));
    assert!(
        deposit(1, &d, &d, "abcd", 1, vec![]).is_err(),
        "a message id is 16 bytes"
    );
}
