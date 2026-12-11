use super::*;
use std::path::Path;

fn program(name: &str) -> bool {
    has_executable_extension(Path::new("/t/9").join(name).as_path())
}

#[test]
fn every_listed_extension_is_a_program_in_any_case() {
    for ext in EXECUTABLE_EXTENSIONS {
        assert!(program(&format!("a.{ext}")), "{ext}");
        assert!(program(&format!("a.{}", ext.to_uppercase())), "{ext}");
    }
}

#[test]
fn the_named_types_are_programs() {
    for name in [
        "x.app",
        "run.sh",
        "SETUP.EXE",
        "a.AppImage",
        "b.Command",
        "c.ps1",
    ] {
        assert!(program(name), "{name}");
    }
}

#[test]
fn documents_are_not_programs() {
    for name in [
        "a.pdf",
        "b.docx",
        "c.png",
        "notes.txt",
        "README",
        "archive.tar.gz",
    ] {
        assert!(!program(name), "{name}");
    }
}

#[test]
fn only_the_last_extension_counts_and_a_disguise_does_not_help() {
    assert!(program("invoice.pdf.exe"));
    assert!(!program("setup.exe.pdf"));
}

#[test]
fn trailing_dots_and_spaces_are_ignored_as_windows_ignores_them() {
    assert!(program("a.exe."));
    assert!(program("a.exe .. "));
}

#[test]
fn a_dotfile_is_named_not_typed() {
    assert!(!program(".sh"), "a file called .sh has no extension");
    assert!(!program(".bashrc"));
}

#[test]
fn any_execute_bit_makes_a_program() {
    assert!(has_exec_bit(0o100));
    assert!(has_exec_bit(0o010));
    assert!(has_exec_bit(0o001));
    assert!(has_exec_bit(0o755));
    assert!(!has_exec_bit(0o644));
    assert!(!has_exec_bit(0o600));
}

#[cfg(unix)]
#[test]
fn a_text_file_with_the_execute_bit_is_not_openable() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("notes.txt");
    std::fs::write(&file, b"#!/bin/sh").unwrap();
    assert!(openable(&file, &std::fs::metadata(&file).unwrap()));
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o744)).unwrap();
    assert!(!openable(&file, &std::fs::metadata(&file).unwrap()));
}
