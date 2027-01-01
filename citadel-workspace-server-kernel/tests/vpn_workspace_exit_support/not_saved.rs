//! A person with the VPN on whose agent cannot write to its store, and what its next start does.

use super::cid_of;
use super::member_machine::{Helper, Watch};
use super::outage::{Ground, Names};
use super::person::{signed_in, signed_in_over, Person};
use crate::vpn_members::WITHIN;
use citadel_internal_service_types::vpn::{VpnAction, VpnServerChoice, VpnState};
use citadel_internal_service_types::{InternalServiceRequest as Ask, VpnSettings, VpnView};
use std::fs::{File, Permissions};
use std::os::fd::{AsRawFd, FromRawFd, RawFd};
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Longer than an agent that starts takes to make the tunnel its settings ask for.
const WOULD_BE_UP_WITHIN: Duration = Duration::from_secs(15);

/// A store that takes no writes: no file can be made or replaced in its folders or opened for
/// writing, and those the agent already has open are open for reading only.
pub struct Unwritable {
    paths: Vec<(PathBuf, Permissions)>,
    /// The number each open file has in this process, and the file as it was opened.
    open: Vec<(RawFd, File)>,
}

impl Unwritable {
    pub fn of(store: &Path) -> Self {
        let (folders, files) = inside(store);
        let open = open_files(&files);
        assert!(!open.is_empty(), "the agent has its store open");
        let folders = folders.into_iter().map(|path| (path, 0o500));
        let paths = folders.chain(files.into_iter().map(|path| (path, 0o400)));
        let paths = paths
            .map(|(path, may)| {
                let was = std::fs::metadata(&path).unwrap().permissions();
                std::fs::set_permissions(&path, Permissions::from_mode(may)).unwrap();
                (path, was)
            })
            .collect();
        let probe = store.join("probe");
        assert!(
            std::fs::write(probe, b"").is_err(),
            "run as an ordinary user"
        );
        Self { paths, open }
    }
}

impl Drop for Unwritable {
    fn drop(&mut self) {
        // An agent that has left closed its files, and another test's connection may have the number.
        for (number, was) in self.open.drain(..) {
            let still = duplicate(number).is_some_and(|file| which(&file) == which(&was));
            if still {
                put_at(&was, number);
            }
        }
        for (path, was) in self.paths.drain(..) {
            std::fs::set_permissions(path, was).unwrap();
        }
    }
}

/// The folders of `store`, itself included, and its files.
fn inside(store: &Path) -> (Vec<PathBuf>, Vec<PathBuf>) {
    let (mut folders, mut files) = (vec![store.to_path_buf()], Vec::new());
    let mut next = 0;
    while let Some(folder) = folders.get(next).cloned() {
        for entry in std::fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            match path.is_dir() {
                true => folders.push(path),
                false => files.push(path),
            }
        }
        next += 1;
    }
    (folders, files)
}

/// Each number under which this process has one of `files` open, now read-only there, with what it
/// was.
fn open_files(files: &[PathBuf]) -> Vec<(RawFd, File)> {
    let readable: Vec<File> = files.iter().map(|f| File::open(f).unwrap()).collect();
    let numbers: Vec<RawFd> = std::fs::read_dir("/dev/fd")
        .unwrap()
        .filter_map(|entry| entry.unwrap().file_name().to_str()?.parse().ok())
        .collect();
    let mut open: Vec<(RawFd, File)> = Vec::new();
    for number in numbers {
        let ours = readable.iter().map(AsRawFd::as_raw_fd);
        let mut ours = ours.chain(open.iter().map(|(_, was)| was.as_raw_fd()));
        if ours.any(|own| own == number) {
            continue;
        }
        let Some(was) = duplicate(number) else {
            continue;
        };
        if let Some(file) = readable.iter().find(|file| which(file) == which(&was)) {
            put_at(file, number);
            open.push((number, was));
        }
    }
    open
}

/// The file itself, whatever number or name it has.
fn which(file: &File) -> (u64, u64) {
    let about = file.metadata().unwrap();
    (about.dev(), about.ino())
}

/// The file open as `number`, under a number of its own; none once it is closed.
fn duplicate(number: RawFd) -> Option<File> {
    // SAFETY: takes no memory, and the number it answers belongs to nobody else.
    unsafe {
        let own = libc::fcntl(number, libc::F_DUPFD_CLOEXEC, 0);
        (own >= 0).then(|| File::from_raw_fd(own))
    }
}

/// Makes `number` name `file`.
pub fn put_at(file: &impl AsRawFd, number: RawFd) {
    // SAFETY: takes no memory; both numbers are open, as every caller has just seen, and whoever owns
    // `number` keeps it.
    let put = unsafe { libc::dup2(file.as_raw_fd(), number) };
    assert_eq!(put, number, "{}", std::io::Error::last_os_error());
}

/// The person turns the VPN on or off on the page, through the workspace's server `exit`.
pub async fn set(person: &mut Person, exit: u64, enabled: bool) -> VpnView {
    let cid = person.cid;
    let settings = VpnSettings {
        enabled,
        server: VpnServerChoice::WorkspaceServer { cid: exit },
        ..VpnSettings::unchosen()
    };
    person
        .vpn(|request_id| Ask::SetVpnSettings {
            request_id,
            cid,
            settings,
        })
        .await
}

/// The member signed in with their VPN on: saved, and its tunnel up.
pub async fn with_vpn_on(ground: &Ground, names: &Names) -> (Person, u64) {
    let exit = cid_of(&ground.exit, names.exit).expect("signed in");
    let mut person = signed_in(ground, names).await;
    let cid = person.cid;
    let offered = async {
        loop {
            let view = person
                .vpn(|request_id| Ask::GetVpnSettings { request_id, cid })
                .await;
            if view.offered.iter().any(|row| row.cid == exit) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    };
    tokio::time::timeout(WITHIN, offered)
        .await
        .expect("offered");
    let action = VpnAction::AgreeWorkspace;
    person
        .vpn(|request_id| Ask::VpnAct {
            request_id,
            cid,
            action,
        })
        .await;
    let watch = Watch::states(person.agent.clone(), cid);
    assert!(set(&mut person, exit, true).await.settings.enabled);
    watch
        .until(0, WITHIN, |s| s.last() == Some(&VpnState::Connected))
        .await;
    (person, exit)
}

/// The member's agent starts on its store, over `helper`: the VPN stays off and reads as off.
pub async fn stays_off_at_the_next_start(ground: &Ground, names: &Names, helper: &Helper) {
    let mut person = signed_in_over(ground, names, helper.socket.clone()).await;
    let cid = person.cid;
    tokio::time::sleep(WOULD_BE_UP_WITHIN).await;
    let state = person.agent.vpn_tunnel_state_of(cid);
    assert!(matches!(state, None | Some(VpnState::Off)), "{state:?}");
    let left = helper.machine.recorded();
    assert_eq!((left.rules, left.device), (None, None), "nothing in force");
    let view = person
        .vpn(|request_id| Ask::GetVpnSettings { request_id, cid })
        .await;
    assert_eq!((view.settings.enabled, view.may_come_back), (false, false));
}
