mod backend_choice;

use backend_choice::{choose_backend, BackendChoice, BACKEND_ENV, DATA_DIR_ENV};
use citadel_internal_service::direct_path::{self, DIRECT_PATH_ENV};
use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service::store_lock::StoreLock;
use citadel_internal_service::stun::{StunServers, STUN_SERVERS_ENV};
use citadel_internal_service::tenant_host::{TenantHostSuffix, TENANT_HOST_SUFFIX_ENV};
use citadel_internal_service::{
    sweep_stale_browser_transfers, BrowserTransferRoot, SystemLauncher,
};
use citadel_sdk::prelude::{BackendType, CertVerification, NodeBuilder, StackedRatchet};
use std::error::Error;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use structopt::StructOpt;

/// What this agent demands of a workspace server's certificate. The generic agent takes a server
/// that says its certificate is self-signed, as self-hosted workspace servers present; an identity
/// account still proves its server by the key it pinned. The agent shipped with Citadel Workspaces
/// is a separate build (the parent repository's binary) and verifies the certificate.
const SERVER_CERTIFICATE: CertVerification = CertVerification::SelfSignedAccepted;

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    citadel_sdk::logging::setup_log();

    // One-shot startup sweep of the shared browser-transfer temp root. Per-request cleanup tasks
    // are cancelled on process exit, so a crash before the 10-min TTL fires leaks the materialised
    // payload file; without this sweep, repeated crashes accumulate orphaned upload bytes without
    // bound. Safe to run before the runtime is built because the helper uses blocking `std::fs`.
    let browser_transfers = BrowserTransferRoot::in_system_temp_dir();
    sweep_stale_browser_transfers(&browser_transfers);

    // Initialize deadlock detector if feature is enabled
    #[cfg(feature = "deadlock-detection")]
    {
        let _ = *DEADLOCK_INIT;
    }

    let opts: Options = Options::from_args();

    // Required, like --bind: resolved before anything listens, so a missing or
    // malformed list stops startup instead of the SDK's built-in servers
    // silently learning this machine's public address.
    let stun_servers = StunServers::resolve(
        std::env::var(STUN_SERVERS_ENV).ok().as_deref(),
        opts.stun_servers.as_deref(),
    )?;
    // Required for the same reason: which hosts are hosted workspaces is the deployment's call.
    let tenant_hosts = TenantHostSuffix::resolve(
        std::env::var(TENANT_HOST_SUFFIX_ENV).ok().as_deref(),
        opts.tenant_host_suffix.as_deref(),
    )?;
    // Required too: when a direct P2P route is trusted and when it falls back to the relay.
    let direct_path = direct_path::resolve(
        std::env::var(DIRECT_PATH_ENV).ok().as_deref(),
        opts.direct_path.as_deref(),
    )?;

    let service = CitadelWorkspaceService::<_, StackedRatchet>::new_tcp(
        opts.bind,
        citadel_internal_service::SERVER_RECONNECT,
        browser_transfers,
        SystemLauncher::shared(),
        SERVER_CERTIFICATE,
        tenant_hosts,
    )
    .await?
    .with_supervisor(citadel_internal_service::AGENT_SUPERVISOR)
    .with_stop_on_signal()
    .with_messenger(citadel_internal_service::AGENT_MESSENGER)?;

    // Resolve the SDK backend from CLI + env (env takes precedence so docker
    // operators can flip backends without rebuilding). `filesystem` is required
    // for file transfer to function — the SDK refuses `SendObject` calls when
    // both peers run on `InMemory`, with the error
    //   "File transfer is not enabled for this p2p session.
    //    Both nodes must use a filesystem backend"
    // There is no default: without an explicit choice the agent refuses to start.
    let backend = resolve_backend(&opts)?;

    // The in-memory backend is convenient for ephemeral dev runs but silently
    // disables P2P file transfer (the SDK refuses `SendObject` unless both
    // peers use a filesystem backend) and loses all account state on restart.
    // Surface that loudly at startup so an operator who forgot to set
    // `INTERNAL_SERVICE_BACKEND=filesystem` in production isn't left guessing
    // why uploads fail.
    if matches!(backend, BackendType::InMemory) {
        citadel_sdk::logging::warn!(
            target: "citadel",
            "Internal service starting with the IN-MEMORY backend: account state is \
             ephemeral and P2P file transfer is DISABLED. Set \
             {BACKEND_ENV}=filesystem (with {DATA_DIR_ENV}) to enable persistence and \
             file transfer."
        );
    }

    // Held for the whole run, from before anything opens the store (store_lock.rs).
    let _store_lock = StoreLock::hold(&backend).map_err(|refused| refused.to_string())?;

    let mut builder = NodeBuilder::default();
    let builder = citadel_internal_service::agent_node::configure(
        &mut builder,
        &service,
        &stun_servers,
        direct_path,
        backend,
        citadel_internal_service::agent_node::NO_WEBTRANSPORT_UNTIL_THE_EDGE,
    )
    .await?;

    if opts.dangerous.unwrap_or(false) {
        builder.with_insecure_skip_cert_verification();
    }

    // A stop (SIGTERM, ctrl-c, an update) ends the node; its TURN allocations are released first.
    let node = builder.build(service)?;
    citadel_internal_service::stop::run_and_release(async move { node.await.map(drop) }).await?;

    Ok(())
}

fn resolve_backend(opts: &Options) -> Result<BackendType, Box<dyn Error>> {
    let env_kind = std::env::var(BACKEND_ENV).ok();
    let env_dir = std::env::var(DATA_DIR_ENV).ok().map(PathBuf::from);
    let data_dir_provided = env_dir.is_some() || opts.data_dir.is_some();

    match choose_backend(
        env_kind.as_deref(),
        env_dir,
        opts.backend.as_deref(),
        opts.data_dir.clone(),
    )? {
        BackendChoice::InMemory => {
            // A data dir with the in-memory backend is a no-op; warn loudly so
            // an operator who set INTERNAL_SERVICE_DATA_DIR but forgot to also
            // set INTERNAL_SERVICE_BACKEND=filesystem isn't surprised by data
            // loss on restart.
            if data_dir_provided {
                citadel_sdk::logging::warn!(
                    target: "citadel",
                    "A data directory was configured but the backend is IN-MEMORY, so it is \
                     IGNORED and all state is ephemeral. Set {BACKEND_ENV}=filesystem \
                     to persist to the configured data directory."
                );
            }
            Ok(BackendType::InMemory)
        }
        BackendChoice::Filesystem(path) => {
            // `BackendType::Filesystem` carries a `String`, so a non-UTF-8 path
            // would be silently rewritten by `to_string_lossy()` (invalid bytes
            // become U+FFFD) — we'd validate/create one directory but hand the
            // SDK a *different*, mangled path, writing state somewhere
            // unexpected (or failing on first write). Reject non-UTF-8 up front
            // so the directory we validate and the path the backend uses are
            // always the same bytes.
            let path_str = path
                .to_str()
                .ok_or_else(|| {
                    std::io::Error::new(
                        std::io::ErrorKind::InvalidInput,
                        format!("backend data dir {path:?} is not valid UTF-8; refusing"),
                    )
                })?
                .to_owned();
            // Create the directory up front so the SDK doesn't fail on first
            // write. The filesystem backend stores sensitive account/node
            // state, so make it private (0700) rather than umask-default
            // (typically 0755, world-readable) on multi-user hosts.
            create_private_data_dir(&path)?;
            // Stamped and checked before the SDK opens it: an SDK serialization
            // change would otherwise present as an agent that cannot read its
            // own accounts, with deleting the volume as the only apparent
            // remedy -- and the keys in it do not come back.
            citadel_internal_service::data_format::check_data_dir(&path)?;
            Ok(BackendType::Filesystem(path_str))
        }
    }
}

/// Create (or tighten) the filesystem-backend data directory as a private
/// `0700` directory on Unix. Tightening an already-existing directory is safe
/// because the service owns its own data dir. Falls back to the platform
/// default elsewhere.
///
/// The filesystem backend stores sensitive account/node state, so the directory
/// must be private and must never be a symlink — following a pre-planted
/// symlink would redirect that state to an attacker-controlled target (CWE-59).
///
/// ## Race-free existing-directory handling
/// For a directory that already exists we open it with
/// `O_NOFOLLOW | O_DIRECTORY | O_CLOEXEC` and then verify ownership (`fstat`)
/// and tighten permissions (`fchmod`) **on the returned file descriptor** — the
/// path is never re-resolved between the check and the chmod. `O_NOFOLLOW`
/// makes the kernel refuse a symlink at the final component (ELOOP) and
/// `O_DIRECTORY` refuses a non-directory (ENOTDIR), so an attacker with write
/// access to the parent cannot swap the verified directory for a symlink in a
/// stat→chmod window (the CWE-59 TOCTOU this function guards against).
///
/// ## Swap-safe immediate parent
/// The SDK later reopens the data dir BY PATH, so validating the directory
/// itself is not enough: if the immediate parent is writable by another user,
/// they can rename/replace the validated dir with a symlink after we return
/// (CWE-59). We therefore require the immediate parent to be one only we (or
/// root) can mutate — a real, non-symlink directory owned by our euid or root,
/// and either not group/world-writable or carrying the sticky bit (which
/// restricts rename/delete of entries to their owner, so a shared `/tmp`-style
/// parent is still safe). We deliberately do NOT walk the full ancestor chain
/// (the operator / volume mount owns it) nor create it recursively; this
/// immediate-parent check is the proportionate CWE-59 mitigation for a
/// config-derived (not request-derived) path.
fn create_private_data_dir(path: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt};
        use std::os::unix::io::AsRawFd;

        let our_euid = unsafe { libc::geteuid() };

        // Validate the IMMEDIATE PARENT first — the SDK reopens the data dir by
        // path later, so a parent another user can write to lets them swap the
        // validated dir for a symlink after we return (CWE-59). Requiring a
        // parent only we or root can mutate makes such a swap impossible for the
        // dir's whole lifetime, covering both the existing-dir and create cases.
        //
        // `Path::new("data").parent()` is `Some("")` (empty), NOT `None`, so a
        // single-component *relative* data dir maps the empty parent to "."
        // (CWD); otherwise `symlink_metadata("")` would fail and reject a valid
        // `--data-dir data`. A truly parent-less path (e.g. "/", which always
        // exists and is handled as an existing dir) yields `None` → "." fallback.
        let parent = path
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        let pmeta = std::fs::symlink_metadata(parent).map_err(|e| {
            std::io::Error::new(
                e.kind(),
                format!("backend data dir parent {parent:?} must already exist: {e}"),
            )
        })?;
        if pmeta.file_type().is_symlink() || !pmeta.is_dir() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                format!(
                    "backend data dir parent {parent:?} is a symlink or not a directory; refusing"
                ),
            ));
        }
        if pmeta.uid() != our_euid && pmeta.uid() != 0 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                format!(
                    "backend data dir parent {parent:?} is owned by uid {} (not us {our_euid} or root); \
                     refusing — another user could swap the data dir for a symlink",
                    pmeta.uid()
                ),
            ));
        }
        let pmode = pmeta.permissions().mode();
        // Group/other-writable is only safe with the sticky bit, which limits
        // rename/delete of entries to their owner (the `/tmp` model).
        if pmode & 0o022 != 0 && pmode & 0o1000 == 0 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                format!(
                    "backend data dir parent {parent:?} is group/world-writable without the sticky bit \
                     (mode {:o}); refusing — another user could swap the data dir for a symlink",
                    pmode & 0o7777
                ),
            ));
        }

        // Parent is swap-safe. Now handle the dir itself. Open it directly with
        // `O_NOFOLLOW | O_DIRECTORY | O_CLOEXEC` so a symlink at `path` fails the
        // open (ELOOP) and a non-directory fails (ENOTDIR), and operate on the
        // returned fd for every check/mutation so nothing re-resolves the path.
        match std::fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_DIRECTORY | libc::O_CLOEXEC)
            .open(path)
        {
            Ok(dir) => {
                // `File::metadata` is `fstat(fd)`: it describes the very inode
                // we hold open, not whatever the path resolves to now.
                let meta = dir.metadata()?;
                if meta.uid() != our_euid {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        format!(
                            "backend data dir {path:?} is owned by uid {} but we are {our_euid}; refusing",
                            meta.uid()
                        ),
                    ));
                }
                // `fchmod` the held fd, never the path → no stat→chmod TOCTOU.
                if unsafe { libc::fchmod(dir.as_raw_fd(), 0o700) } != 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                // Parent already validated as swap-safe above; create ONLY the
                // final component (non-recursive) already-private. `DirBuilder`'s
                // mode is only masked by the umask, and 0o700 has no bits in the
                // umask's usual 0o077 range, so the result is reliably 0700 with
                // no follow-up chmod — which also avoids a create-then-chmod
                // TOCTOU on this first-boot path.
                std::fs::DirBuilder::new().mode(0o700).create(path)
            }
            // ELOOP (a symlink, refused by O_NOFOLLOW), ENOTDIR (a non-directory,
            // refused by O_DIRECTORY), EACCES, etc.: the path exists but is not a
            // private directory we can safely use. Fail closed.
            Err(e) => Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                format!(
                    "backend data dir {path:?} is not a usable private directory ({e}); refusing"
                ),
            )),
        }
    }
    #[cfg(not(unix))]
    {
        // NOTE: non-Unix platforms (e.g. Windows) get only a best-effort
        // `create_dir_all` here — there is no private-ACL tightening and no
        // symlink/ownership validation, so the CWE-59 / private-permissions
        // guarantees of the Unix branch above do NOT hold. The internal service
        // is deployed on Linux (Docker); a hardened Windows path would need the
        // Win32 ACL APIs and is out of scope. Operators on non-Unix hosts must
        // ensure the data directory's parent is trusted and that filesystem
        // ACLs restrict access to the service's own account.
        std::fs::create_dir_all(path)
    }
}

#[derive(Debug, StructOpt)]
#[structopt(
    name = "internal-service",
    about = "Used for running a local service for citadel applications"
)]
struct Options {
    #[structopt(short, long)]
    bind: SocketAddr,
    #[structopt(short, long)]
    dangerous: Option<bool>,
    /// Account storage backend: "filesystem" or "in-memory" (tests/dev only: ephemeral).
    /// Required (no default); `INTERNAL_SERVICE_BACKEND` env var overrides this.
    #[structopt(long)]
    backend: Option<String>,
    /// Directory used by the filesystem backend; required with it (no default).
    /// Ignored when backend is "in-memory".
    /// `INTERNAL_SERVICE_DATA_DIR` env var overrides this.
    #[structopt(long, parse(from_os_str))]
    data_dir: Option<PathBuf>,
    /// Exactly three comma-separated STUN servers as host:port (no scheme), e.g.
    /// "stun.cloudflare.com:3478,stun1.l.google.com:19302,stun4.l.google.com:19302".
    /// Required; `INTERNAL_SERVICE_STUN_SERVERS` env var overrides this.
    #[structopt(long)]
    stun_servers: Option<String>,
    /// The domain hosted workspaces live one label under, with a leading dot, e.g.
    /// ".work.avarok.net". Required; `INTERNAL_SERVICE_TENANT_HOST_SUFFIX` env var overrides this.
    #[structopt(long)]
    tenant_host_suffix: Option<String>,
    /// When a direct P2P route is trusted and when it is demoted to the server relay, e.g.
    /// "probe_interval_ms=2000,probe_timeout_ms=10000,ack_timeout_ms=10000".
    /// Required; `INTERNAL_SERVICE_DIRECT_PATH` env var overrides this.
    #[structopt(long)]
    direct_path: Option<String>,
}

#[cfg(feature = "deadlock-detection")]
lazy_static::lazy_static! {
    static ref DEADLOCK_INIT: () = {
        let _ = std::thread::spawn(move || {
            info!(target: "gadget", "Executing deadlock detector ...");
            use std::thread;
            use std::time::Duration;
            use parking_lot::deadlock;
            use citadel_sdk::logging::*;
            loop {
                std::thread::sleep(Duration::from_secs(5));
                let deadlocks = deadlock::check_deadlock();
                if deadlocks.is_empty() {
                    continue;
                }

                error!(target: "citadel", "{} deadlocks detected", deadlocks.len());
                for (i, threads) in deadlocks.iter().enumerate() {
                    error!(target: "citadel", "Deadlock #{}", i);
                    for t in threads {
                        error!(target: "citadel", "Thread Id {:#?}", t.thread_id());
                        error!(target: "citadel", "{:#?}", t.backtrace());
                    }
                }
            }
        });
    };
}

#[cfg(test)]
mod tests {
    #[cfg(unix)]
    #[test]
    fn create_private_data_dir_creates_a_0700_dir() {
        use super::create_private_data_dir;
        use std::os::unix::fs::PermissionsExt;
        let base = std::env::temp_dir().join(format!("cid-datadir-ok-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        // The immediate parent must already exist (we no longer create the
        // parent chain recursively); the volume mount provides it in prod.
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.join("internal-service-data");
        create_private_data_dir(&dir).expect("should create the data dir");
        let mode = std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o700, "data dir should be private 0700");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn create_private_data_dir_rejects_symlink_and_non_dir() {
        use super::create_private_data_dir;
        let base = std::env::temp_dir().join(format!("cid-datadir-bad-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();

        // A symlink at the data-dir path must be refused (CWE-59).
        let target = base.join("target");
        std::fs::create_dir_all(&target).unwrap();
        let link = base.join("link");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        let err = create_private_data_dir(&link).expect_err("symlink must be rejected");
        assert_eq!(err.kind(), std::io::ErrorKind::PermissionDenied);

        // A regular file at the path must be refused too.
        let file = base.join("afile");
        std::fs::write(&file, b"x").unwrap();
        let err = create_private_data_dir(&file).expect_err("non-dir must be rejected");
        assert_eq!(err.kind(), std::io::ErrorKind::PermissionDenied);

        let _ = std::fs::remove_dir_all(&base);
    }

    /// A single-component *relative* data dir (e.g. `--data-dir data`) has an
    /// empty `Path::parent()`, which must be treated as "." rather than making
    /// `symlink_metadata("")` fail and the service refuse to start. Regression
    /// test for that edge case.
    #[cfg(unix)]
    #[test]
    fn create_private_data_dir_accepts_single_component_relative_path() {
        use super::create_private_data_dir;
        use std::os::unix::fs::PermissionsExt;

        // Relative name created under the test's CWD; unique per process so
        // parallel test binaries don't collide. Removed by the guard on drop
        // (incl. panic-unwind) so we never leave junk in the crate dir.
        let rel = std::path::PathBuf::from(format!("cid-reldir-{}", std::process::id()));
        struct RelGuard(std::path::PathBuf);
        impl Drop for RelGuard {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let _ = std::fs::remove_dir_all(&rel);
        let _guard = RelGuard(rel.clone());

        create_private_data_dir(&rel)
            .expect("single-component relative data dir should be created");

        let meta = std::fs::symlink_metadata(&rel).expect("relative data dir should exist");
        assert!(meta.is_dir(), "relative data dir should be a directory");
        assert_eq!(
            meta.permissions().mode() & 0o777,
            0o700,
            "relative data dir should be 0700"
        );
    }

    /// An already-existing, loosely-permissioned data dir we own must be
    /// tightened to 0700 — this exercises the `open(O_NOFOLLOW)` + `fchmod`
    /// path (the race-free existing-directory branch), distinct from the
    /// first-boot create branch.
    #[cfg(unix)]
    #[test]
    fn create_private_data_dir_tightens_existing_loose_dir() {
        use super::create_private_data_dir;
        use std::os::unix::fs::PermissionsExt;
        let base = std::env::temp_dir().join(format!("cid-datadir-tighten-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();

        // A pre-existing world-readable/executable dir (mode 0755) we own.
        let dir = base.join("loose");
        std::fs::create_dir(&dir).unwrap();
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(
            std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777,
            0o755
        );

        create_private_data_dir(&dir).expect("existing dir should be tightened, not rejected");

        assert_eq!(
            std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777,
            0o700,
            "existing data dir should be tightened to 0700"
        );
        let _ = std::fs::remove_dir_all(&base);
    }

    /// A data dir whose immediate parent is group/world-writable WITHOUT the
    /// sticky bit must be refused — another local user could swap the dir for a
    /// symlink before the SDK reopens it by path (CWE-59). With the sticky bit
    /// set (the `/tmp` model) the same parent is acceptable, since only an
    /// entry's owner can rename/delete it.
    #[cfg(unix)]
    #[test]
    fn create_private_data_dir_rejects_world_writable_nonsticky_parent() {
        use super::create_private_data_dir;
        use std::os::unix::fs::PermissionsExt;
        let base =
            std::env::temp_dir().join(format!("cid-datadir-wwparent-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.join("data");

        // World-writable, no sticky bit → unsafe parent → refuse.
        std::fs::set_permissions(&base, std::fs::Permissions::from_mode(0o777)).unwrap();
        let err = create_private_data_dir(&dir)
            .expect_err("world-writable non-sticky parent must be refused");
        assert_eq!(err.kind(), std::io::ErrorKind::PermissionDenied);
        assert!(
            !dir.exists(),
            "must not have created the dir under an unsafe parent"
        );

        // Sticky bit set (like /tmp) → safe parent → accept and create 0700.
        std::fs::set_permissions(&base, std::fs::Permissions::from_mode(0o1777)).unwrap();
        create_private_data_dir(&dir).expect("sticky world-writable parent should be accepted");
        assert_eq!(
            std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777,
            0o700
        );
        let _ = std::fs::remove_dir_all(&base);
    }
}
