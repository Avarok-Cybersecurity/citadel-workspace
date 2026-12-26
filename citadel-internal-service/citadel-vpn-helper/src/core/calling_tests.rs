//! The caller check's rule, asked about callers that are the agent in all parts but one.

use citadel_vpn_helper_client::wire::Refusal;

use super::callers::{parse, Callers};
use super::calling::*;

const AGENT: FileId = FileId {
    device: 8,
    inode: 77,
};
const GROUP: u32 = 993;

fn installed() -> Installed {
    Installed {
        files: vec![AGENT],
        group: GROUP,
    }
}

fn package() -> Callers {
    parse("# install\nlinux_user=1000\nlinux_agent_path=/usr/bin/citadel-agent\nlinux_agent_group=citadel-vpn-agent\n").unwrap()
}

#[test]
fn the_user_the_group_and_the_file_are_each_required() {
    let c = package();
    let ask = |uid, gid, file| judge(&c, uid, gid, Some(&installed()), || Ok(file));
    assert_eq!(ask(1000, GROUP, AGENT), Ok(()));
    assert_eq!(ask(1001, GROUP, AGENT), Err(Refused::User));
    assert_eq!(ask(1000, 1000, AGENT), Err(Refused::Group));
    for other in [FileId { inode: 78, ..AGENT }, FileId { device: 9, ..AGENT }] {
        assert_eq!(ask(1000, GROUP, other), Err(Refused::Program), "{other:?}");
    }
}

#[test]
fn nothing_of_a_caller_without_the_group_or_the_users_leave_is_opened() {
    let c = package();
    for (uid, gid) in [(1001, GROUP), (1000, 1000)] {
        let r = judge(&c, uid, gid, Some(&installed()), || panic!("opened"));
        assert!(r.is_err());
    }
    let r = judge(&Callers::default(), 0, 0, None, || panic!("opened"));
    assert_eq!(r, Err(Refused::Group), "an empty file admits nobody");
}

#[test]
fn an_agent_that_is_not_installed_admits_nobody_by_path() {
    let r = judge(&package(), 1000, GROUP, None, || Ok(AGENT));
    assert_eq!(r, Err(Refused::Group));
}

/// The page offers an administrator's approval only for the first.
#[test]
fn only_the_installed_agent_is_told_that_its_user_is_not_allowed() {
    let ask = |uid, gid| {
        let ruled = judge(&package(), uid, gid, Some(&installed()), || Ok(AGENT));
        ruled.unwrap_err().answer()
    };
    assert_eq!(ask(1001, GROUP), Some(Refusal::NotAuthorised));
    assert_eq!(ask(1001, 1001), Some(Refusal::NotTheAgent));
    assert_eq!(ask(1000, 1000), Some(Refusal::NotTheAgent));
    assert_eq!(Refused::Gone.answer(), None);
}

#[test]
fn a_start_time_is_read_past_any_program_name() {
    let rest = "S 1 2 3 0 -1 4194560 100 0 0 0 1 2 0 0 20 0 9 0 88123 1000 200";
    for name in ["agent", "a) S 1 2 (b", "a b"] {
        assert_eq!(started(&format!("42 ({name}) {rest}")), Some(88123));
    }
    assert_eq!(started("42 agent S"), None);
    assert_eq!(started("42 (agent) S 1"), None);
}
