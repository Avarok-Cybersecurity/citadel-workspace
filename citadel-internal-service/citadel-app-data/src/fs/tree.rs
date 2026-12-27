//! Whole-tree operations over a [`Backend`]'s single steps.

use super::backend::{Backend, Create};
use super::path::within;
use std::io::{Error, ErrorKind, Result};
use std::path::{Path, PathBuf};

pub(crate) fn fail(kind: ErrorKind, path: &Path, why: &str) -> Error {
    Error::new(kind, format!("{}: {why}", path.display()))
}

/// Everything beneath `dir`, a directory before its children; true marks a directory.
async fn beneath(fs: &impl Backend, dir: &Path) -> Result<Vec<(PathBuf, bool)>> {
    let mut found = Vec::new();
    let mut open = vec![dir.to_path_buf()];
    while let Some(dir) = open.pop() {
        for (name, kind) in fs.children(&dir).await? {
            let path = within(&dir, name);
            if kind.is_dir() {
                open.push(path.clone());
            }
            found.push((path, kind.is_dir()));
        }
    }
    Ok(found)
}

pub(super) async fn remove_tree(fs: &impl Backend, dir: &Path) -> Result<()> {
    for (path, is_dir) in beneath(fs, dir).await?.into_iter().rev() {
        if is_dir {
            fs.unlink_dir(&path).await?;
        } else {
            fs.unlink(&path).await?;
        }
    }
    if dir.as_os_str().is_empty() {
        return Ok(());
    }
    fs.unlink_dir(dir).await
}

pub(super) async fn create_dir_all(fs: &impl Backend, dir: &Path) -> Result<()> {
    let mut missing = Vec::new();
    for ancestor in dir.ancestors().filter(|a| !a.as_os_str().is_empty()) {
        match fs.stat(ancestor).await {
            Ok(m) if m.is_dir() => break,
            Ok(_) => return Err(fail(ErrorKind::NotADirectory, ancestor, "is a file")),
            Err(e) if e.kind() == ErrorKind::NotFound => missing.push(ancestor),
            Err(e) => return Err(e),
        }
    }
    for dir in missing.into_iter().rev() {
        match fs.make_dir(dir).await {
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            other => other?,
        }
    }
    Ok(())
}

pub(super) async fn relocate(fs: &impl Backend, from: &Path, to: &Path) -> Result<()> {
    let moved = fs.stat(from).await?;
    if from == to {
        return Ok(());
    }
    if moved.is_file() {
        let bytes = fs.load(from).await?;
        fs.store(to, &bytes, Create::OrReplace).await?;
        return fs.unlink(from).await;
    }
    if from.as_os_str().is_empty() || to.starts_with(from) {
        return Err(fail(
            ErrorKind::InvalidInput,
            to,
            "a directory cannot move into itself",
        ));
    }
    match fs.make_dir(to).await {
        Err(e) if e.kind() == ErrorKind::AlreadyExists => {
            if fs.stat(to).await?.is_file() {
                return Err(fail(ErrorKind::NotADirectory, to, "is a file"));
            }
            if !fs.children(to).await?.is_empty() {
                return Err(fail(ErrorKind::DirectoryNotEmpty, to, "is not empty"));
            }
        }
        other => other?,
    }
    for (path, is_dir) in beneath(fs, from).await? {
        let rest = path.strip_prefix(from).unwrap_or(&path);
        let target = within(to, rest);
        if is_dir {
            fs.make_dir(&target).await?;
        } else {
            let bytes = fs.load(&path).await?;
            fs.store(&target, &bytes, Create::OrReplace).await?;
        }
    }
    remove_tree(fs, from).await
}
