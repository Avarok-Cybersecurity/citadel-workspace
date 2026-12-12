//! `ReceivedFileAction`'s decision on a real filesystem, with a launcher that records instead
//! of starting anything. Every refusal must leave the launcher untouched.

use super::{act, Refused};
use crate::kernel::pulled_reads::Recorded;
use crate::kernel::requests::file::file_identity::identify;
use crate::kernel::requests::file::os_launcher_fake::{Launch, RecordingLauncher};
use crate::kernel::requests::file::read_pulled::sdk_transfer_root;
use citadel_internal_service_types::ReceivedFileActionKind::{self, Inspect, Open, Reveal};
use citadel_internal_service_types::ReceivedFileRefusal;
use citadel_sdk::prelude::BackendType;
use std::path::{Path, PathBuf};

/// An agent home with the SDK's transfer directory and a sender's folder in it.
fn home() -> (tempfile::TempDir, PathBuf) {
    let home = tempfile::tempdir().unwrap();
    let root = sdk_transfer_root(&BackendType::Filesystem(
        home.path().to_string_lossy().into_owned(),
    ))
    .unwrap();
    std::fs::create_dir_all(root.join("9")).unwrap();
    (home, root)
}

/// Writes `name` under the sender's folder and records it as the agent would.
fn received(root: &Path, name: &str) -> Recorded {
    let saved = root.join("9").join(name);
    std::fs::write(&saved, b"contents").unwrap();
    recorded(&saved)
}

fn recorded(saved: &Path) -> Recorded {
    let identity = identify(saved).expect("a regular file");
    Recorded {
        saved: saved.to_path_buf(),
        identity,
        transfer: None,
    }
}

fn refused(
    root: &Path,
    file: &Recorded,
    action: ReceivedFileActionKind,
    want: ReceivedFileRefusal,
) {
    let launcher = RecordingLauncher::default();
    assert_eq!(
        act(root, file, action, &launcher),
        Err(Refused::of(want)),
        "{action:?} of {:?}",
        file.saved
    );
    assert_eq!(launcher.calls(), vec![], "a refusal launched something");
}

#[test]
fn a_recorded_file_outside_the_transfer_folder_is_refused() {
    let (home, root) = home();
    let outside = home.path().join("accounts.secret");
    std::fs::write(&outside, b"keys").unwrap();
    for action in [Inspect, Open, Reveal] {
        refused(
            &root,
            &recorded(&outside),
            action,
            ReceivedFileRefusal::OutsideTransfers,
        );
    }
}

#[cfg(unix)]
#[test]
fn a_link_inside_the_folder_to_a_file_outside_it_is_refused() {
    let (home, root) = home();
    let outside = home.path().join("notes.pdf");
    std::fs::write(&outside, b"keys").unwrap();
    let link = root.join("9").join("notes.pdf");
    std::os::unix::fs::symlink(&outside, &link).unwrap();
    // The identity of the very file the link reaches: only confinement stops it.
    let file = Recorded {
        saved: link,
        identity: identify(&outside).unwrap(),
        transfer: None,
    };
    for action in [Open, Reveal] {
        refused(&root, &file, action, ReceivedFileRefusal::OutsideTransfers);
    }
}

#[test]
fn programs_and_scripts_are_not_opened_in_any_letter_case() {
    let (_home, root) = home();
    for name in ["Installer.app", "run.sh", "SETUP.EXE", "invoice.pdf.exe"] {
        refused(
            &root,
            &received(&root, name),
            Open,
            ReceivedFileRefusal::Executable,
        );
    }
}

#[cfg(unix)]
#[test]
fn a_text_file_with_the_execute_bit_is_not_opened() {
    use std::os::unix::fs::PermissionsExt;
    let (_home, root) = home();
    let saved = root.join("9").join("notes.txt");
    std::fs::write(&saved, b"#!/bin/sh").unwrap();
    std::fs::set_permissions(&saved, std::fs::Permissions::from_mode(0o700)).unwrap();
    refused(
        &root,
        &recorded(&saved),
        Open,
        ReceivedFileRefusal::Executable,
    );
}

#[test]
fn a_file_replaced_after_it_was_recorded_is_refused() {
    let (_home, root) = home();
    let file = received(&root, "report.pdf");
    std::fs::remove_file(&file.saved).unwrap();
    std::fs::write(&file.saved, b"someone else's").unwrap();
    for action in [Inspect, Open, Reveal] {
        refused(&root, &file, action, ReceivedFileRefusal::Replaced);
    }
}

#[test]
fn a_deleted_file_is_gone() {
    let (_home, root) = home();
    let file = received(&root, "report.pdf");
    std::fs::remove_file(&file.saved).unwrap();
    refused(&root, &file, Open, ReceivedFileRefusal::Gone);
}

#[test]
fn a_folder_is_not_a_file() {
    let (_home, root) = home();
    let file = received(&root, "report.pdf");
    let folder = Recorded {
        saved: root.join("9"),
        identity: file.identity,
        transfer: None,
    };
    refused(&root, &folder, Reveal, ReceivedFileRefusal::NotAFile);
}

#[test]
fn a_document_is_opened_at_its_canonical_recorded_path() {
    let (_home, root) = home();
    let file = received(&root, "report.pdf");
    let launcher = RecordingLauncher::default();
    assert_eq!(act(&root, &file, Open, &launcher), Ok(true));
    let canonical = root.canonicalize().unwrap().join("9").join("report.pdf");
    assert_eq!(launcher.calls(), vec![Launch::Open(canonical)]);
}

#[test]
fn a_program_is_still_revealed_in_its_folder() {
    let (_home, root) = home();
    let file = received(&root, "Installer.app");
    let launcher = RecordingLauncher::default();
    assert_eq!(act(&root, &file, Reveal, &launcher), Ok(false));
    let canonical = root.canonicalize().unwrap().join("9").join("Installer.app");
    assert_eq!(launcher.calls(), vec![Launch::Reveal(canonical)]);
}

#[test]
fn inspect_says_whether_open_is_allowed_and_launches_nothing() {
    let (_home, root) = home();
    let launcher = RecordingLauncher::default();
    let document = received(&root, "report.pdf");
    let script = received(&root, "run.sh");
    assert_eq!(act(&root, &document, Inspect, &launcher), Ok(true));
    assert_eq!(act(&root, &script, Inspect, &launcher), Ok(false));
    assert_eq!(launcher.calls(), vec![]);
}

#[test]
fn a_launcher_that_fails_is_reported_as_such() {
    let (_home, root) = home();
    let file = received(&root, "report.pdf");
    let launcher = RecordingLauncher::failing();
    assert_eq!(
        act(&root, &file, Open, &launcher),
        Err(Refused::of(ReceivedFileRefusal::LaunchFailed))
    );
}

#[test]
fn every_refusal_has_a_plain_sentence() {
    use ReceivedFileRefusal::*;
    for refusal in [
        NotReceived,
        Gone,
        Replaced,
        OutsideTransfers,
        NotAFile,
        Executable,
        LaunchFailed,
        NoFilesystem,
    ] {
        let message = Refused::of(refusal).message;
        assert!(message.len() > 20, "{refusal:?}: {message}");
        assert!(
            !message.contains("::") && !message.contains('{'),
            "{message}"
        );
    }
}
