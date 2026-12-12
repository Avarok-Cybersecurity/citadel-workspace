use super::materialize_byte_contents;
use crate::kernel::files::host::HostFiles;
use crate::kernel::files::AgentFiles;
use crate::kernel::requests::file::transfer_root::BrowserTransferRoot;
use citadel_sdk::prelude::BackendType;
use std::path::Path;
use std::sync::Arc;

fn files(root: &Path) -> Arc<dyn AgentFiles> {
    let root = BrowserTransferRoot::at(root.to_path_buf());
    Arc::new(HostFiles::new(root, &BackendType::InMemory))
}

/// Exercises the IO-error branch of `materialize_byte_contents`. We point
/// the root at a regular FILE so securing/creating the per-request dir
/// under it fails (root "is not a directory").
#[tokio::test]
async fn materialize_returns_err_when_write_fails() {
    let base = tempfile::tempdir().unwrap();
    let root_as_file = base.path().join("not-a-dir");
    std::fs::write(&root_as_file, b"x").expect("create regular file at root path");

    let result = materialize_byte_contents(files(&root_as_file), "file.bin", vec![1, 2, 3]).await;
    assert!(
        result.is_err(),
        "expected IO error when root is a file, got Ok({:?})",
        result.ok()
    );
    let msg = result.unwrap_err().into_string();
    assert!(
        msg.contains("Failed to write browser file to temp"),
        "unexpected error message: {msg}"
    );
}

/// Happy-path counterpart to `materialize_returns_err_when_write_fails`.
/// A reasonable filename and small payload must produce a path under the
/// given root, with the file actually present on disk, containing the
/// bytes we asked for, and written with private 0600 perms.
#[tokio::test]
async fn materialize_writes_payload_to_temp_path() {
    let base = tempfile::tempdir().unwrap();
    let root = base.path().join("uploads");
    let path = materialize_byte_contents(files(&root), "hello.bin", vec![0xDE, 0xAD, 0xBE, 0xEF])
        .await
        .expect("materialize should succeed");

    // Path lives under the root we provided.
    assert!(
        path.starts_with(&root),
        "path {path:?} not under root {root:?}"
    );
    assert_eq!(path.file_name().and_then(|n| n.to_str()), Some("hello.bin"));

    // File on disk has exactly the bytes we wrote.
    let read_back = std::fs::read(&path).expect("read written temp file");
    assert_eq!(read_back, vec![0xDE, 0xAD, 0xBE, 0xEF]);

    // The payload file is private (0600) and its parent dir is 0700.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let file_mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(file_mode, 0o600, "payload file should be 0600");
        let dir_mode = std::fs::metadata(path.parent().unwrap())
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(dir_mode, 0o700, "request dir should be 0700");
    }
}
