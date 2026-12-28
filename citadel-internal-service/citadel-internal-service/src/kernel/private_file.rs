//! A small private record on disk: written whole to a temporary file and renamed over the old
//! one, so a crash leaves either record and never half of one. On Unix the folder is synced after
//! the rename, so a write that returned outlasts a power loss; Windows offers no such call, and
//! there the order of two writes rests on the file system's own journal. The directory is created private
//! (0700) and the file 0600. Shared by the identity store and the RE-VFS seed vault.

use std::path::Path;

/// The record at `dir/file_name`, `None` when there is none.
pub(crate) async fn read(dir: &Path, file_name: &str) -> Result<Option<Vec<u8>>, String> {
    let path = dir.join(file_name);
    let read = crate::rt::spawn_blocking(move || std::fs::read(path)).await;
    match read.map_err(|err| err.to_string())? {
        Ok(bytes) => Ok(Some(bytes)),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(format!("reading {}: {err}", dir.display())),
    }
}

/// Replaces the record at `dir/file_name` through `dir/temp_name`.
pub(crate) async fn write(
    dir: &Path,
    file_name: &'static str,
    temp_name: &'static str,
    record: Vec<u8>,
) -> Result<(), String> {
    let owned = dir.to_path_buf();
    crate::rt::spawn_blocking(move || write_blocking(&owned, file_name, temp_name, &record))
        .await
        .map_err(|err| err.to_string())?
        .map_err(|err| format!("writing {}: {err}", dir.display()))
}

/// Removes the record at `dir/file_name`, if there is one.
pub(crate) async fn remove(dir: &Path, file_name: &'static str) -> Result<(), String> {
    let owned = dir.to_path_buf();
    crate::rt::spawn_blocking(move || remove_blocking(&owned, file_name))
        .await
        .map_err(|err| err.to_string())?
        .map_err(|err| format!("removing a record of {}: {err}", dir.display()))
}

fn remove_blocking(dir: &Path, file_name: &str) -> std::io::Result<()> {
    match std::fs::remove_file(dir.join(file_name)) {
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        removed => removed?,
    }
    #[cfg(unix)]
    std::fs::File::open(dir)?.sync_all()?;
    Ok(())
}

fn write_blocking(
    dir: &Path,
    file_name: &str,
    temp_name: &str,
    record: &[u8],
) -> std::io::Result<()> {
    use std::io::Write;
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(dir)?;
    let temp = dir.join(temp_name);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&temp)?;
    file.write_all(record)?;
    file.sync_all()?;
    std::fs::rename(&temp, dir.join(file_name))?;
    #[cfg(unix)]
    std::fs::File::open(dir)?.sync_all()?;
    Ok(())
}
