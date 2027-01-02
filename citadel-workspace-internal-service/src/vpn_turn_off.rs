//! `citadel-agent --turn-vpn-off`, `--turn-vpn-on` and `--vpn-blocks`, each alone on the command line: done, said,
//! and the process ends, for a person whose agent does not answer. They are looked for before the
//! agent's own options, whose required flags they do without.

use citadel_internal_service::vpn_by_hand::{
    allow_on, blocks_alone, turn_off, TURN_VPN_OFF, TURN_VPN_ON, VPN_BLOCKS,
};
use std::ffi::OsString;

type Done = fn() -> Result<String, String>;

fn requested(args: impl Iterator<Item = OsString>) -> Option<Done> {
    let args: Vec<OsString> = args.collect();
    let is = |command: &str| {
        let flags = command.split_whitespace().skip(1);
        args.iter()
            .map(OsString::as_os_str)
            .eq(flags.map(std::ffi::OsStr::new))
    };
    if is(TURN_VPN_OFF) {
        Some(turn_off)
    } else if is(TURN_VPN_ON) {
        Some(allow_on)
    } else if is(VPN_BLOCKS) {
        Some(blocks_alone)
    } else {
        None
    }
}

/// Ends the process if this start is one of them.
pub(crate) fn run_if_requested() {
    let Some(done) = requested(std::env::args_os().skip(1)) else {
        return;
    };
    match done() {
        Ok(told) => {
            println!("{told}");
            std::process::exit(0)
        }
        Err(told) => {
            eprintln!("{told}");
            std::process::exit(1)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_such_a_flag_alone_is_a_request() {
        let asks = |args: &[&str]| requested(args.iter().map(OsString::from)).is_some();
        assert!(asks(&["--turn-vpn-off"]) && asks(&["--turn-vpn-on"]));
        assert!(asks(&["--vpn-blocks"]));
        let others: [&[&str]; 4] = [
            &[],
            &["--version"],
            &["--turn-vpn-off", "--bind"],
            &["--bind", "--turn-vpn-off"],
        ];
        for other in others {
            assert!(!asks(other), "{other:?}");
        }
    }
}
