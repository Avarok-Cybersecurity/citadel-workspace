//! A shared folder's files, as [`Backend`] asks for them.

use super::version::{Kind, MAX_PATH_BYTES};
use super::view::{change, view, Shown};
use super::volume::Volume;
use crate::blob::sha;
use crate::fs::{fail, sandboxed, Backend, Create, FileType, Kv, Metadata};
use citadel_app_sdk_types::Bytes;
use std::ffi::OsString;
use std::io::{ErrorKind, Result};
use std::path::{Path, PathBuf};

fn text(path: &Path) -> &str {
    path.to_str().unwrap_or_default()
}

impl<K: Kv> Volume<K> {
    fn shown(&self, path: &Path) -> Option<Shown> {
        if text(path).is_empty() {
            return Some(Shown::Dir);
        }
        view(&self.state().tree).remove(text(path))
    }

    fn check_parent(&self, path: &Path) -> Result<()> {
        let parent = path.parent().unwrap_or(Path::new(""));
        match self.shown(parent) {
            Some(Shown::Dir) => Ok(()),
            Some(Shown::File(_)) => Err(fail(ErrorKind::NotADirectory, parent, "is a file")),
            None => Err(fail(ErrorKind::NotFound, parent, "no such directory")),
        }
    }

    async fn change(&self, path: &Path, kind: Kind, contents: Option<&[u8]>) -> Result<()> {
        let now = self.shown(path);
        let versions = change(&self.state().tree, now, text(path), kind, &self.me);
        let ids = versions.iter().map(|v| v.id()).collect();
        // The one that carries the contents first: a cut-off after it leaves a file too many.
        let mut contents = contents;
        for version in versions.into_iter().rev() {
            self.keep(version, contents.take()).await?;
        }
        self.made(ids);
        Ok(())
    }
}

impl<K: Kv> Backend for Volume<K> {
    const SHARED: bool = true;

    fn resolve(&self, path: &Path) -> Result<PathBuf> {
        let path = sandboxed(path)?;
        if text(&path).len() > MAX_PATH_BYTES {
            return Err(fail(
                ErrorKind::InvalidFilename,
                &path,
                "the path is too long",
            ));
        }
        Ok(path)
    }

    async fn stat(&self, path: &Path) -> Result<Metadata> {
        let missing = || fail(ErrorKind::NotFound, path, "no such file or directory");
        match self.shown(path).ok_or_else(missing)? {
            Shown::Dir => Ok(Metadata::dir()),
            Shown::File(id) => {
                let state = self.state();
                let content = state.tree.get(&id).and_then(|v| v.content());
                content
                    .map(|(_, len)| Metadata::file(len as u64))
                    .ok_or_else(missing)
            }
        }
    }

    async fn load(&self, path: &Path) -> Result<Vec<u8>> {
        let mut tried = None;
        loop {
            let id = match self.shown(path) {
                Some(Shown::File(id)) => id,
                Some(Shown::Dir) => {
                    return Err(fail(ErrorKind::IsADirectory, path, "is a directory"))
                }
                None => return Err(fail(ErrorKind::NotFound, path, "no such file")),
            };
            let Some(version) = self.state().tree.get(&id).cloned() else {
                continue;
            };
            match self.replica.get_contents(&version).await {
                // Replaced meanwhile, here or in another window of this member's? Once more.
                Err(e) if e.kind() == ErrorKind::InvalidData && tried != Some(id) => {
                    tried = Some(id);
                    self.refresh().await?;
                }
                contents => return contents,
            }
        }
    }

    async fn store(&self, path: &Path, bytes: &[u8], create: Create) -> Result<()> {
        let _turn = self.turn.lock().await;
        self.check_parent(path)?;
        if bytes.len() > self.limits.max_file_bytes {
            return Err(fail(
                ErrorKind::FileTooLarge,
                path,
                "is too large for a shared folder",
            ));
        }
        let kind = Kind::File {
            len: bytes.len() as u32,
            sha: Bytes(sha(bytes).to_vec()),
        };
        match (self.shown(path), create) {
            (Some(_), Create::New) => {
                return Err(fail(ErrorKind::AlreadyExists, path, "exists"));
            }
            (Some(Shown::Dir), _) => {
                return Err(fail(ErrorKind::IsADirectory, path, "is a directory"));
            }
            (Some(Shown::File(id)), _) => {
                let same = self.state().tree.get(&id).is_some_and(|v| v.kind == kind);
                if same {
                    return Ok(());
                }
            }
            (None, _) => {}
        }
        self.change(path, kind, Some(bytes)).await
    }

    async fn make_dir(&self, path: &Path) -> Result<()> {
        let _turn = self.turn.lock().await;
        if self.shown(path).is_some() {
            return Err(fail(ErrorKind::AlreadyExists, path, "exists"));
        }
        self.check_parent(path)?;
        self.change(path, Kind::Dir, None).await
    }

    async fn children(&self, dir: &Path) -> Result<Vec<(OsString, FileType)>> {
        match self.shown(dir) {
            Some(Shown::Dir) => {}
            Some(Shown::File(_)) => return Err(fail(ErrorKind::NotADirectory, dir, "is a file")),
            None => return Err(fail(ErrorKind::NotFound, dir, "no such directory")),
        }
        let child = |(path, shown): (String, Shown)| {
            let path = Path::new(&path);
            let name = path.file_name().filter(|_| path.parent() == Some(dir))?;
            let kind = match shown {
                Shown::Dir => FileType::DIR,
                Shown::File(_) => FileType::FILE,
            };
            Some((name.to_os_string(), kind))
        };
        Ok(view(&self.state().tree)
            .into_iter()
            .filter_map(child)
            .collect())
    }

    async fn unlink(&self, path: &Path) -> Result<()> {
        let _turn = self.turn.lock().await;
        match self.shown(path) {
            Some(Shown::File(_)) => self.change(path, Kind::Gone, None).await,
            Some(Shown::Dir) => Err(fail(ErrorKind::IsADirectory, path, "is a directory")),
            None => Err(fail(ErrorKind::NotFound, path, "no such file")),
        }
    }

    async fn unlink_dir(&self, path: &Path) -> Result<()> {
        let _turn = self.turn.lock().await;
        if text(path).is_empty() {
            return Err(fail(
                ErrorKind::InvalidInput,
                path,
                "the folder itself stays",
            ));
        }
        if !self.children(path).await?.is_empty() {
            return Err(fail(ErrorKind::DirectoryNotEmpty, path, "is not empty"));
        }
        self.change(path, Kind::Gone, None).await
    }
}
