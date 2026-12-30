use super::*;
use std::os::unix::fs::PermissionsExt;

struct Folder(PathBuf);

impl Folder {
    fn new(name: &str) -> Self {
        let name = format!("citadel-{name}-{}", std::process::id());
        Self(std::env::temp_dir().join(name))
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn mode(path: &Path) -> u32 {
    std::fs::metadata(path).unwrap().permissions().mode() & 0o777
}

/// Control: leave the modes to the system -> both are readable by others.
#[test]
fn what_is_written_reads_back_and_nobody_else_may_read_it() {
    let folder = Folder::new("records");
    let mut files = ConnectionFiles::in_folder(Some(folder.0.clone()));
    assert!(files.days().unwrap().is_empty());
    files.append(20_451, "a\n").unwrap();
    files.append(20_451, "b\n").unwrap();
    std::fs::write(folder.0.join("notes.txt"), "the operator's own").unwrap();
    assert_eq!(files.days().unwrap(), [20_451]);
    let mut lines = Vec::new();
    files
        .read(20_451, &mut |line| lines.push(line.to_owned()))
        .unwrap();
    assert_eq!(lines, ["a\n", "b\n"]);
    let path = folder.0.join("connections-2025-12-29.tsv");
    assert_eq!((mode(&folder.0), mode(&path)), (0o700, 0o600));
    files.delete(20_451).unwrap();
    assert!(!path.exists() && files.days().unwrap().is_empty());
}

#[test]
fn a_folder_others_may_enter_is_refused() {
    let folder = Folder::new("open-records");
    std::fs::create_dir_all(&folder.0).unwrap();
    std::fs::set_permissions(&folder.0, std::fs::Permissions::from_mode(0o755)).unwrap();
    let files = ConnectionFiles::in_folder(Some(folder.0.clone()));
    assert!(files.days().is_err());
    assert!(ConnectionFiles::in_folder(None).days().is_err());
}
