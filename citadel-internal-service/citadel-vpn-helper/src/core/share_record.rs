//! What an exit has changed on the machine, as its own file keeps it: every change begun and not
//! undone, oldest first.

use citadel_vpn::{Begun, Family};
use serde::{Deserialize, Serialize};

use crate::core::share::EXIT_DEVICE;

const VERSION: u16 = 1;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Change {
    Egress(Begun),
    Device,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Written {
    version: u16,
    changes: Vec<Change>,
}

/// The file's text for `changes`.
pub fn written(changes: &[Change]) -> Vec<u8> {
    let written = Written {
        version: VERSION,
        changes: changes.to_vec(),
    };
    bincode::serialize(&written).expect("a record always serializes")
}

/// The changes of a file; of one this helper did not write, all there may have been.
pub fn read(bytes: &[u8]) -> Vec<Change> {
    match citadel_vpn::codec::decode_strict::<Written>(bytes) {
        Ok(w) if w.version == VERSION => w.changes,
        _ => whatever_it_was(),
    }
}

/// What an unreadable file may have stood for. The names are fixed, so all but the switches can
/// be undone; those stay as they are, which forwards nothing without the rest.
pub fn whatever_it_was() -> Vec<Change> {
    let family = Family::V4;
    let tun = EXIT_DEVICE.to_owned();
    vec![
        Change::Egress(Begun::Table),
        Change::Device,
        Change::Egress(Begun::Routes(family)),
        Change::Egress(Begun::Rule { family, tun }),
    ]
}
