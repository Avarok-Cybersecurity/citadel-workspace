//! Where the loopback certificates are kept between runs (SBIO: the driver sees only the trait).
//!
//! On disk, in `<data dir>/loopback-wt/`: `current.pem` and `next.pem` (certificate and private
//! key, with the mint time), and `link`, the `<port>.<hash>` the menu-bar app appends to the URL
//! it opens. The directory is 0700 and every file 0600: the keys authenticate nothing beyond
//! this machine's loopback, but nobody else on it has any business reading them. Each file is
//! written to a temporary name and renamed, so a crash never leaves half a key.

use super::StoredCert;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Slot {
    Current,
    Next,
}

impl Slot {
    fn file(self) -> &'static str {
        match self {
            Slot::Current => "current.pem",
            Slot::Next => "next.pem",
        }
    }
}

pub trait CertStore: Send + Sync + 'static {
    /// `Ok(None)` when the slot is empty; an error for a file that exists and cannot be read.
    fn load(&self, slot: Slot) -> io::Result<Option<StoredCert>>;
    fn save(&self, slot: Slot, cert: &StoredCert) -> io::Result<()>;
    fn clear(&self, slot: Slot) -> io::Result<()>;
    /// The `<port>.<hex>` the menu-bar app opens the web UI with.
    fn write_link(&self, link: &str) -> io::Result<()>;
}

/// The agent's data directory.
pub struct FsCertStore {
    dir: PathBuf,
}

const MINTED: &str = "# minted-unix: ";

/// The file the menu-bar link is written to, inside the store's directory.
pub const LINK_FILE: &str = "link";

impl FsCertStore {
    /// `dir` is created (0700) if missing; an existing one is tightened to 0700.
    pub fn open(dir: impl Into<PathBuf>) -> io::Result<Self> {
        let dir = dir.into();
        fs::create_dir_all(&dir)?;
        restrict(&dir, 0o700)?;
        Ok(Self { dir })
    }

    fn write_private(&self, name: &str, bytes: &[u8]) -> io::Result<()> {
        let tmp = self.dir.join(format!(".{name}.tmp"));
        let _ = fs::remove_file(&tmp);
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options.open(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        fs::rename(&tmp, self.dir.join(name))
    }
}

#[cfg(unix)]
fn restrict(path: &Path, mode: u32) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(mode))
}

/// Windows: the data directory is under the user's profile, whose ACL already excludes others.
#[cfg(not(unix))]
fn restrict(_path: &Path, _mode: u32) -> io::Result<()> {
    Ok(())
}

pub fn encode(cert: &StoredCert) -> io::Result<String> {
    let certificate = wtransport::tls::Certificate::from_der(cert.cert_der.clone())
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e.to_string()))?;
    let key = wtransport::tls::PrivateKey::from_der_pkcs8(cert.key_der.clone());
    Ok(format!(
        "{MINTED}{}\n{}{}",
        cert.minted_unix,
        certificate.to_pem(),
        key.to_secret_pem()
    ))
}

pub fn decode(text: &str) -> io::Result<StoredCert> {
    let invalid = |why: &str| io::Error::new(io::ErrorKind::InvalidData, why.to_string());
    let minted_unix = text
        .lines()
        .find_map(|l| l.strip_prefix(MINTED))
        .and_then(|v| v.trim().parse::<u64>().ok())
        .ok_or_else(|| invalid("no mint time"))?;
    let cert_der = rustls_pemfile::certs(&mut text.as_bytes())
        .next()
        .ok_or_else(|| invalid("no certificate"))??
        .to_vec();
    let key_der = match rustls_pemfile::private_key(&mut text.as_bytes())? {
        Some(tokio_rustls::rustls::pki_types::PrivateKeyDer::Pkcs8(k)) => {
            k.secret_pkcs8_der().to_vec()
        }
        _ => return Err(invalid("no PKCS#8 private key")),
    };
    Ok(StoredCert {
        minted_unix,
        cert_der,
        key_der,
    })
}

impl CertStore for FsCertStore {
    fn load(&self, slot: Slot) -> io::Result<Option<StoredCert>> {
        match fs::read_to_string(self.dir.join(slot.file())) {
            Ok(text) => decode(&text).map(Some),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e),
        }
    }

    fn save(&self, slot: Slot, cert: &StoredCert) -> io::Result<()> {
        self.write_private(slot.file(), encode(cert)?.as_bytes())
    }

    fn clear(&self, slot: Slot) -> io::Result<()> {
        match fs::remove_file(self.dir.join(slot.file())) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }

    fn write_link(&self, link: &str) -> io::Result<()> {
        self.write_private(LINK_FILE, format!("{link}\n").as_bytes())
    }
}

/// For an agent with no data directory (the in-memory backend): certificates last the process.
#[derive(Default)]
pub struct MemoryCertStore {
    slots: Mutex<[Option<StoredCert>; 2]>,
    link: Mutex<Option<String>>,
}

impl MemoryCertStore {
    pub fn link(&self) -> Option<String> {
        self.link.lock().ok()?.clone()
    }
}

fn index(slot: Slot) -> usize {
    match slot {
        Slot::Current => 0,
        Slot::Next => 1,
    }
}

impl CertStore for MemoryCertStore {
    fn load(&self, slot: Slot) -> io::Result<Option<StoredCert>> {
        Ok(self
            .slots
            .lock()
            .map_err(|_| io::Error::other("poisoned"))?[index(slot)]
        .clone())
    }
    fn save(&self, slot: Slot, cert: &StoredCert) -> io::Result<()> {
        self.slots
            .lock()
            .map_err(|_| io::Error::other("poisoned"))?[index(slot)] = Some(cert.clone());
        Ok(())
    }
    fn clear(&self, slot: Slot) -> io::Result<()> {
        self.slots
            .lock()
            .map_err(|_| io::Error::other("poisoned"))?[index(slot)] = None;
        Ok(())
    }
    fn write_link(&self, link: &str) -> io::Result<()> {
        *self.link.lock().map_err(|_| io::Error::other("poisoned"))? = Some(link.to_string());
        Ok(())
    }
}

#[cfg(test)]
#[path = "store_tests.rs"]
mod tests;
