//! The caller check's rule, asked about callers that are the agent in all parts but one.

use std::io::Read;

use super::callers::{parse, Callers};
use super::calling::*;

const AGENT: FileId = FileId {
    device: 8,
    inode: 77,
};
const GROUP: u32 = 993;

struct Running(FileId, &'static [u8]);

impl Program for Running {
    fn id(&self) -> FileId {
        self.0
    }
    fn digest(&mut self) -> Result<[u8; 32], Refused> {
        Ok(digest(self.1, 1024).unwrap().unwrap())
    }
}

fn installed() -> Installed {
    Installed {
        files: vec![AGENT],
        group: GROUP,
    }
}

fn package() -> Callers {
    parse("# install\nlinux_user=1000\nlinux_agent_path=/usr/bin/citadel-agent\nlinux_agent_group=citadel-vpn-agent\n").unwrap()
}

fn app_image(bytes: &[u8]) -> Callers {
    let d = digest(bytes, 1024).unwrap().unwrap();
    let hex: String = d.iter().map(|b| format!("{b:02x}")).collect();
    parse(&format!("linux_user=1000\nlinux_agent_sha3_256={hex}\n")).unwrap()
}

#[test]
fn the_user_the_group_and_the_file_are_each_required() {
    let c = package();
    let ask = |uid, gid, file| {
        judge(&c, uid, gid, Some(&installed()), || {
            Ok(Running(file, b"agent"))
        })
    };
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
        let r = judge::<Running>(&c, uid, gid, Some(&installed()), || panic!("opened"));
        assert!(r.is_err());
    }
    let r = judge::<Running>(&Callers::default(), 0, 0, None, || panic!("opened"));
    assert_eq!(r, Err(Refused::User), "an empty file admits nobody");
}

#[test]
fn an_agent_that_is_not_installed_admits_nobody_by_path() {
    let r = judge(&package(), 1000, GROUP, None, || Ok(Running(AGENT, b"")));
    assert_eq!(r, Err(Refused::Group));
}

#[test]
fn a_digest_admits_what_is_running_and_nothing_it_could_not_read() {
    let c = app_image(b"agent");
    let ask = |bytes| judge(&c, 1000, 1000, None, || Ok(Running(AGENT, bytes)));
    assert_eq!(ask(b"agent"), Ok(()));
    assert_eq!(ask(b"other"), Err(Refused::Program));
    let served = judge::<Running>(&c, 1000, 1000, None, || Err(Refused::ServedByAUser));
    assert_eq!(served, Err(Refused::ServedByAUser));
}

#[test]
fn a_program_is_read_in_pieces_and_no_further_than_the_limit() {
    struct Endless(u64);
    impl Read for Endless {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            self.0 += buf.len() as u64;
            assert!(self.0 < 1 << 20, "read on past the limit");
            Ok(buf.len())
        }
    }
    assert_eq!(digest(Endless(0), 200_000).unwrap(), None);
    let long = vec![7u8; 200_000];
    let whole = digest(&long[..], 200_000).unwrap().unwrap();
    assert_eq!(digest(&long[..], 199_999).unwrap(), None);
    // `head -c 200000 /dev/zero | tr '\0' '\007' | openssl dgst -sha3-256`
    let hex: String = whole.iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(
        hex,
        "5a00128c7a5c6c9a55f4ef99d0d275c298416db3865a64379590791ad2f4a82a"
    );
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
