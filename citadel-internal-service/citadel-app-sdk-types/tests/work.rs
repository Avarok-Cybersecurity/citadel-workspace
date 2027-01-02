//! An app reports the units it hands out, and is asked for some back. Additive, ABI minor 8.

use citadel_app_sdk_types::abi::{ABI_MINOR, ABI_MINOR_WORK};
use citadel_app_sdk_types::calls::{ReportWork, WorkHost, WorkStep, WorkUnit};
use citadel_app_sdk_types::{decode, encode, AppEvent, Capability, HostOp};
use serde::de::DeserializeOwned;
use serde::Serialize;
use std::fmt::Debug;

fn same<T: Serialize + DeserializeOwned + PartialEq + Debug>(value: T) {
    assert_eq!(decode::<T>(&encode(&value)).unwrap(), value);
}

#[test]
fn it_is_abi_minor_8_and_needs_no_permission_of_its_own() {
    const { assert!(ABI_MINOR >= ABI_MINOR_WORK) };
    assert_eq!((ABI_MINOR_WORK, ReportWork::OP), (8, 8));
    assert_eq!(ReportWork { units: vec![] }.granted_by(), [Capability::Ui]);
    assert!(Capability::Ui.is_intrinsic());
}

#[test]
fn every_step_comes_back_as_it_was() {
    let member = WorkHost::Member {
        username: "ada".into(),
    };
    let steps = [
        WorkStep::Waiting,
        WorkStep::Sent {
            to: member,
            bytes: u32::MAX,
        },
        WorkStep::Sent {
            to: WorkHost::Server,
            bytes: 0,
        },
        WorkStep::Back { bytes: 7 },
        WorkStep::Checked { right: false },
        WorkStep::Lost,
        WorkStep::Here,
    ];
    let units = (0u32..).zip(steps).map(|(id, step)| WorkUnit { id, step });
    same(ReportWork {
        units: units.collect(),
    });
    same(AppEvent::WorkStop { units: vec![3, 9] });
}
