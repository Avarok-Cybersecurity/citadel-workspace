//! One suite, run on every kind of folder: the same calls behave the same.
#![allow(clippy::unwrap_used)] // a test fails where it unwraps

mod support;

use citadel_app_data::fs::{Filesystem, OpenOptions};
use std::io::{ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use support::refused;

async fn names(fs: &impl Filesystem, dir: PathBuf) -> Vec<String> {
    let entries = fs.read_dir(dir).await.unwrap().map(|e| e.unwrap());
    entries
        .map(|e| e.file_name().into_string().unwrap())
        .collect()
}

on_every_folder!(files_are_written_read_and_listed, |fs, root| {
    let at = |p: &str| root.join(p);
    refused(fs.write(at("no/such.txt"), "x").await, ErrorKind::NotFound);
    refused(fs.read(at("a.txt")).await, ErrorKind::NotFound);
    fs.create_dir_all(at("a/b")).await.unwrap();
    fs.create_dir_all(at("a/b")).await.unwrap();
    refused(fs.create_dir(at("a")).await, ErrorKind::AlreadyExists);
    fs.write(at("a/b/one.txt"), "one").await.unwrap();
    fs.write(at("a/b/one.txt"), "two").await.unwrap();
    assert_eq!(fs.read_to_string(at("a/b/one.txt")).await.unwrap(), "two");
    assert_eq!(fs.metadata(at("a/b/one.txt")).await.unwrap().len(), 3);
    assert!(fs.metadata(at("a/b")).await.unwrap().is_dir());
    fs.write(at("a/z"), [0xff]).await.unwrap();
    refused(fs.read_to_string(at("a/z")).await, ErrorKind::InvalidData);
    assert_eq!(names(&fs, at("a")).await, ["b", "z"]);
    refused(fs.read_dir(at("a/z")).await, ErrorKind::NotADirectory);
    refused(fs.write(at("a/b"), "x").await, ErrorKind::IsADirectory);
    assert!(fs.exists(at("a/z")).await.unwrap() && !fs.exists(at("a/y")).await.unwrap());
});

on_every_folder!(
    things_are_removed_only_when_asked_for_by_kind,
    |fs, root| {
        let at = |p: &str| root.join(p);
        fs.create_dir_all(at("d/e")).await.unwrap();
        fs.write(at("d/e/f"), "f").await.unwrap();
        refused(fs.remove_dir(at("d")).await, ErrorKind::DirectoryNotEmpty);
        refused(fs.remove_file(at("nothing")).await, ErrorKind::NotFound);
        assert!(
            fs.remove_file(at("d/e")).await.is_err(),
            "a directory is no file"
        );
        fs.remove_dir_all(at("d")).await.unwrap();
        assert!(!fs.exists(at("d/e/f")).await.unwrap() && !fs.exists(at("d")).await.unwrap());
    }
);

on_every_folder!(files_and_directories_are_moved_and_copied, |fs, root| {
    let at = |p: &str| root.join(p);
    fs.create_dir_all(at("from/in")).await.unwrap();
    fs.write(at("from/in/x"), "x").await.unwrap();
    fs.write(at("old"), "old").await.unwrap();
    assert_eq!(fs.copy(at("old"), at("from/copy")).await.unwrap(), 3);
    fs.rename(at("from"), at("to")).await.unwrap();
    assert_eq!(fs.read_to_string(at("to/in/x")).await.unwrap(), "x");
    assert!(!fs.exists(at("from")).await.unwrap());
    fs.rename(at("old"), at("to/in/x")).await.unwrap();
    assert_eq!(fs.read_to_string(at("to/in/x")).await.unwrap(), "old");
    refused(
        fs.rename(at("to"), at("to/in/to")).await,
        ErrorKind::InvalidInput,
    );
    refused(fs.rename(at("gone"), at("x")).await, ErrorKind::NotFound);
});

on_every_folder!(
    a_large_file_survives_and_replacing_it_leaves_nothing_behind,
    |fs, root| {
        let at = |p: &str| root.join(p);
        let large: Vec<u8> = (0..700_000u32).map(|n| (n % 251) as u8).collect();
        fs.write(at("large"), &large).await.unwrap();
        assert_eq!(fs.read(at("large")).await.unwrap(), large);
        fs.write(at("large"), "small").await.unwrap();
        assert_eq!(fs.read_to_string(at("large")).await.unwrap(), "small");
        assert_eq!(names(&fs, root.clone()).await, ["large"]);
    }
);

on_every_folder!(an_open_file_reads_writes_seeks_and_appends, |fs, root| {
    let path = root.join("log");
    refused(fs.open(&path).await, ErrorKind::NotFound);
    let mut file = fs.create(&path).await.unwrap();
    file.write_all(b"hello world").unwrap();
    assert_eq!(fs.metadata(&path).await.unwrap().len(), 0, "not saved yet");
    file.sync_all().await.unwrap();
    file.seek(SeekFrom::Start(6)).unwrap();
    file.write_all(b"earth").unwrap();
    file.sync_all().await.unwrap();
    refused(file.read(&mut [0; 4]), ErrorKind::PermissionDenied);

    let mut options = OpenOptions::new();
    let mut log = options
        .append(true)
        .read(true)
        .open_in(&fs, &path)
        .await
        .unwrap();
    log.write_all(b"!").unwrap();
    log.sync_all().await.unwrap();
    log.seek(SeekFrom::End(-6)).unwrap();
    let mut tail = String::new();
    log.read_to_string(&mut tail).unwrap();
    assert_eq!(tail, "earth!");
    assert_eq!(fs.read_to_string(&path).await.unwrap(), "hello earth!");
    refused(log.seek(SeekFrom::Current(-99)), ErrorKind::InvalidInput);

    let mut new = OpenOptions::new();
    refused(
        new.write(true).create_new(true).open_in(&fs, &path).await,
        ErrorKind::AlreadyExists,
    );
    refused(
        OpenOptions::new().create(true).open_in(&fs, &path).await,
        ErrorKind::InvalidInput,
    );
});
