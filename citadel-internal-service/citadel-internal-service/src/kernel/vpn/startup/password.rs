//! The account's password, from the file `[account].password_file` names: refused if others can
//! read it, and taken as its one line.

/// Whether a file with Unix permission bits `mode` is the owner's alone.
pub fn password_file_is_private(mode: u32) -> bool {
    mode & 0o077 == 0
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PasswordError {
    Empty,
    /// More than one line: which of them is the password is not guessed.
    Lines,
}

impl std::fmt::Display for PasswordError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Empty => f.write_str("the password file is empty"),
            Self::Lines => f.write_str("the password file holds more than one line"),
        }
    }
}

impl std::error::Error for PasswordError {}

/// The password in `contents`: its one line, without the newline that ends it, if one does.
pub fn password(contents: &[u8]) -> Result<&[u8], PasswordError> {
    let line = contents.strip_suffix(b"\n").unwrap_or(contents);
    if line.contains(&b'\n') {
        return Err(PasswordError::Lines);
    }
    match line.is_empty() {
        true => Err(PasswordError::Empty),
        false => Ok(line),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_owner_may_read_the_password_file() {
        assert!(password_file_is_private(0o600));
        assert!(password_file_is_private(0o400));
        assert!(!password_file_is_private(0o640));
        assert!(!password_file_is_private(0o604));
    }

    #[test]
    fn the_password_is_the_files_one_line() {
        assert_eq!(password(b"s3cret pass\n"), Ok(&b"s3cret pass"[..]));
        assert_eq!(password(b"s3cret"), Ok(&b"s3cret"[..]));
        assert_eq!(password(b"one\ntwo\n"), Err(PasswordError::Lines));
        assert_eq!(password(b"\n"), Err(PasswordError::Empty));
    }
}
