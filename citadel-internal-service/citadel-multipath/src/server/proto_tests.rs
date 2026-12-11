//! The directory answer's served list was added after the answer shipped: each side decodes
//! the other's shape.

use super::Answer;
use crate::ids::{Cid, DeviceId};
use crate::path::{DeviceEntry, DeviceKey, DeviceSet, SignedRevocations};
use crate::plan::Presence;
use minicbor::{Decode, Encode};

/// `Answer` as it shipped, before field 1.
#[derive(Debug, PartialEq, Eq, Encode, Decode)]
enum Before {
    #[n(1)]
    Devices(#[n(0)] DeviceSet),
}

fn set() -> DeviceSet {
    DeviceSet(alloc::vec![DeviceEntry {
        device: DeviceId {
            cid: Cid(2),
            device: [7; 16],
        },
        key: DeviceKey(alloc::vec![1, 2, 3]),
        presence: Presence::Offline,
    }])
}

#[test]
fn an_answer_from_before_the_list_decodes_with_none() {
    let bytes = minicbor::to_vec(Before::Devices(set())).unwrap();
    let now: Answer = minicbor::decode(&bytes).unwrap();
    assert_eq!(now, Answer::Devices(set(), None));
}

#[test]
fn a_decoder_from_before_the_list_skips_it() {
    let list = Some(SignedRevocations(alloc::vec![9; 40]));
    let bytes = minicbor::to_vec(Answer::Devices(set(), list.clone())).unwrap();
    let then: Before = minicbor::decode(&bytes).unwrap();
    assert_eq!(then, Before::Devices(set()));
    let now: Answer = minicbor::decode(&bytes).unwrap();
    assert_eq!(now, Answer::Devices(set(), list));
}
