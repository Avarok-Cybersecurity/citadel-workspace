//! The in-page agent's file layer over a directory on disk: the same trait object it runs over
//! in a browser, whose own stores pass the SDK's store suite.

use super::*;
use async_trait::async_trait;
use citadel_user::backend::file_io::{AsyncStreamWriter, DirEntry, FileIO, FileStat};
use citadel_user::backend::std_file_io::StdFileIO;
use citadel_user::misc::AccountError;
use std::sync::Arc;

/// A disk with only so much room, as a browser's quota leaves; `Err` is a browser that cannot
/// say, as a Safari worker, which has no `navigator.storage`.
struct Quota(Result<Option<u64>, &'static str>);

#[async_trait]
impl FileIO for Quota {
    async fn create_dir_all(&self, path: &str) -> Result<(), AccountError> {
        StdFileIO.create_dir_all(path).await
    }
    async fn write_file(&self, path: &str, data: &[u8]) -> Result<(), AccountError> {
        StdFileIO.write_file(path, data).await
    }
    async fn read_file(&self, path: &str) -> Result<Vec<u8>, AccountError> {
        StdFileIO.read_file(path).await
    }
    async fn remove_file(&self, path: &str) -> Result<(), AccountError> {
        StdFileIO.remove_file(path).await
    }
    async fn remove_dir_all(&self, path: &str) -> Result<(), AccountError> {
        StdFileIO.remove_dir_all(path).await
    }
    async fn read_dir(&self, path: &str) -> Result<Vec<DirEntry>, AccountError> {
        StdFileIO.read_dir(path).await
    }
    async fn create_streaming_writer(
        &self,
        path: &str,
    ) -> Result<Box<dyn AsyncStreamWriter>, AccountError> {
        StdFileIO.create_streaming_writer(path).await
    }
    async fn stat(&self, path: &str) -> Result<FileStat, AccountError> {
        StdFileIO.stat(path).await
    }
    async fn exists(&self, path: &str) -> Result<bool, AccountError> {
        StdFileIO.exists(path).await
    }
    async fn read_range(&self, p: &str, at: u64, len: usize) -> Result<Vec<u8>, AccountError> {
        StdFileIO.read_range(p, at, len).await
    }
    async fn available_bytes(&self) -> Result<Option<u64>, AccountError> {
        self.0.map_err(|why| AccountError::msg(why.to_string()))
    }
}

fn files(home: &Path, left: Option<u64>) -> StoreFiles {
    files_over(home, Ok(left))
}

fn files_over(home: &Path, left: Result<Option<u64>, &'static str>) -> StoreFiles {
    let home = home.to_string_lossy().into_owned();
    let io = Arc::new(Quota(left));
    std::fs::create_dir_all(Path::new(&home).join("staged")).unwrap();
    let staged = BrowserTransferRoot::at(PathBuf::from("staged"));
    StoreFiles::new(FileStore { home, io }, staged)
}

async fn sent(files: &StoreFiles, path: &Path) -> (String, Vec<u8>) {
    let mut source = files.source(path).await.unwrap();
    let mut stream = source.try_get_async_stream().unwrap().unwrap();
    let len = stream.length() as usize;
    let bytes = stream.next_exact(len).await.unwrap();
    (source.get_source_name().unwrap(), bytes)
}

#[tokio::test]
async fn a_staged_file_is_sent_as_it_came_under_its_own_name() {
    let home = tempfile::tempdir().unwrap();
    let files = files(home.path(), None);
    let mut staged = files.stage("../holiday photo.png", 7).await.unwrap();
    staged.append(b"abcd").await.unwrap();
    assert!(
        files.source(&staged.path).await.is_err(),
        "a file that is still coming in is not there to send"
    );
    staged.append(b"efg").await.unwrap();
    assert!(staged.append(b"h").await.is_err(), "past its size");
    let (name, bytes) = sent(&files, &staged.path).await;
    assert_eq!(
        (name.as_str(), bytes.as_slice()),
        ("holiday photo.png", &b"abcdefg"[..])
    );

    let mut empty = files.stage("empty.txt", 0).await.unwrap();
    empty.append(b"").await.unwrap();
    assert_eq!(sent(&files, &empty.path).await.1, b"");
}

#[tokio::test]
async fn removing_a_staged_file_takes_its_directory_whether_it_was_finished_or_not() {
    let home = tempfile::tempdir().unwrap();
    let files = files(home.path(), None);
    let mut done = files.stage("a", 1).await.unwrap();
    done.append(b"a").await.unwrap();
    let mut part = files.stage("b", 2).await.unwrap();
    part.append(b"b").await.unwrap();
    for staged in [done, part] {
        let dir = staged.dir.clone();
        staged.give_up().await;
        files.remove_staged_dir(&dir).await.unwrap();
        assert!(!dir.exists());
        files.remove_staged_dir(&dir).await.unwrap();
    }
}

#[tokio::test]
async fn what_no_agent_can_use_after_a_restart_is_cleared() {
    let home = tempfile::tempdir().unwrap();
    let files = files(home.path(), None);
    let kept = home.path().join("transfers/7/a.txt");
    std::fs::create_dir_all(kept.parent().unwrap()).unwrap();
    std::fs::write(&kept, b"received").unwrap();
    let pulled = home.path().join("transfers/pulled/7/b.txt");
    std::fs::create_dir_all(pulled.parent().unwrap()).unwrap();
    std::fs::write(&pulled, b"fetched").unwrap();
    let mut left = files.stage("b", 2).await.unwrap();
    left.append(b"b").await.unwrap();
    std::mem::forget(left);
    files.clear_leftovers().await.unwrap();
    assert!(!home.path().join("staged").exists());
    assert!(!pulled.exists(), "a fetched copy is fetched again");
    assert!(kept.exists(), "received files stay");
    files.clear_leftovers().await.unwrap();
}

#[tokio::test]
async fn a_file_there_is_no_room_for_is_refused_before_it_is_begun() {
    let home = tempfile::tempdir().unwrap();
    let files = files(home.path(), Some(3 << 20));
    let refused = files.stage("big.bin", 4 << 20).await.err().unwrap();
    assert!(refused.contains("needs 4.0 MB"), "{refused}");
    assert!(refused.contains("3.0 MB left"), "{refused}");
    assert_eq!(files.room_for(4 << 20).await, Err(refused));
    let staging = home.path().join("staged");
    assert_eq!(std::fs::read_dir(&staging).unwrap().count(), 0);
    // Two that fit one at a time do not fit together, and giving one up makes room again.
    let first = files.stage("a", 2 << 20).await.unwrap();
    let refused = files.stage("b", 2 << 20).await.err().unwrap();
    assert!(
        refused.contains("needs 2.0 MB") && refused.contains("1.0 MB left"),
        "{refused}"
    );
    first.give_up().await;
    assert!(files.stage("b", 2 << 20).await.is_ok());
}

#[tokio::test]
async fn a_received_file_is_read_only_while_it_is_the_one_recorded() {
    let home = tempfile::tempdir().unwrap();
    let files = files(home.path(), None);
    let saved = home.path().join("transfers/7/a.txt");
    std::fs::create_dir_all(saved.parent().unwrap()).unwrap();
    std::fs::write(&saved, b"received").unwrap();
    let identity = files.identify(&saved).await.unwrap();
    let read = |at, len| files.read_received(&saved, &identity, at, len);
    assert_eq!(read(0, 4).await.unwrap(), (8, b"rece".to_vec()));
    assert_eq!(read(4, 100).await.unwrap(), (8, b"ived".to_vec()));

    std::fs::write(&saved, b"replaced!").unwrap();
    assert!(read(0, 4).await.unwrap_err().contains("replaced"));
    std::fs::remove_file(&saved).unwrap();
    assert!(read(0, 4).await.unwrap_err().contains("gone"));
    assert!(!files.holds(&saved).await);
    assert_eq!(files.identify(&saved).await, None);
}

#[tokio::test]
async fn only_the_folder_of_received_files_is_read() {
    let home = tempfile::tempdir().unwrap();
    let files = files(home.path(), None);
    std::fs::create_dir_all(home.path().join("transfers")).unwrap();
    let account = home.path().join("account.hca");
    std::fs::write(&account, b"keys").unwrap();
    let identity = files.identify(&account).await.unwrap();
    let around = home.path().join("transfers/../account.hca");
    for path in [account, around] {
        let refused = files.read_received(&path, &identity, 0, 4).await;
        assert!(refused.unwrap_err().contains("outside"), "{path:?}");
    }
}

#[tokio::test]
async fn a_browser_that_cannot_say_its_room_still_takes_files_up_to_a_bound() {
    for left in [Err("this global scope has no navigator.storage"), Ok(None)] {
        let home = tempfile::tempdir().unwrap();
        let files = files_over(home.path(), left);
        let mut staged = files.stage("photo.png", 3).await.unwrap();
        staged.append(b"abc").await.unwrap();
        assert_eq!(sent(&files, &staged.path).await.1, b"abc");
        let refused = files.room_for(ROOM_WHEN_UNSAID + 1).await.unwrap_err();
        assert!(refused.contains("does not say"), "{refused}");
        let promised = files.stage("a", ROOM_WHEN_UNSAID).await.unwrap();
        assert!(
            files.stage("b", 1).await.is_err(),
            "the bound is for all uploads together"
        );
        promised.give_up().await;
    }
}
