//! A server stores a published key only when its verifier says the key is the publishing
//! device's own, and the directory never serves a key that was refused.

mod server;

use citadel_multipath::path::{DeviceKey, DeviceSet};
use citadel_multipath::server::{Answer, Op, Refusal, ServerFrame};
use server::{dev, own_key, Server, ROOMY};

fn answer(frame: ServerFrame) -> Result<Answer, Refusal> {
    match frame {
        ServerFrame::Reply { answer, .. } => answer,
        other => panic!("not a reply: {other:?}"),
    }
}

fn listed(s: &mut Server, cid: u64) -> DeviceSet {
    match answer(s.call(dev(1), Op::Devices { cid: dev(cid).cid })) {
        Ok(Answer::Devices(set, _)) => set,
        other => panic!("not a device set: {other:?}"),
    }
}

/// Control: drop the verifier call in `Service::answer` → the forged key is Published and listed.
#[test]
fn a_key_that_is_not_the_devices_own_is_refused_and_never_listed() {
    let mut s = Server::new(ROOMY);
    let forged = Op::Publish {
        key: own_key(dev(3)),
    };
    assert!(matches!(
        answer(s.call(dev(2), forged)),
        Err(Refusal::KeyNotVouched(_))
    ));
    let keys: Vec<DeviceKey> = listed(&mut s, 2).0.into_iter().map(|e| e.key).collect();
    assert_eq!(
        keys,
        vec![own_key(dev(2))],
        "the earlier, vouched key stands"
    );
}

#[test]
fn the_devices_own_key_is_published() {
    let mut s = Server::new(ROOMY);
    let own = Op::Publish {
        key: own_key(dev(2)),
    };
    assert_eq!(answer(s.call(dev(2), own)), Ok(Answer::Published));
}
