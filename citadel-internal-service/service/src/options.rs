//! The command line of the standalone agent binary.

use clap::Parser;
use std::net::SocketAddr;
use std::path::PathBuf;

#[derive(Debug, Parser)]
#[command(
    name = "internal-service",
    version,
    about = "Used for running a local service for citadel applications"
)]
pub struct Options {
    #[arg(short, long)]
    pub bind: SocketAddr,
    #[arg(short, long)]
    pub dangerous: Option<bool>,
    /// Account storage backend: "filesystem" or "in-memory" (tests/dev only: ephemeral).
    /// Required (no default); `INTERNAL_SERVICE_BACKEND` env var overrides this.
    #[arg(long)]
    pub backend: Option<String>,
    /// Directory used by the filesystem backend; required with it (no default).
    /// Ignored when backend is "in-memory".
    /// `INTERNAL_SERVICE_DATA_DIR` env var overrides this.
    #[arg(long)]
    pub data_dir: Option<PathBuf>,
    /// Exactly three comma-separated STUN servers as host:port (no scheme), e.g.
    /// "stun.cloudflare.com:3478,stun1.l.google.com:19302,stun4.l.google.com:19302".
    /// Required; `INTERNAL_SERVICE_STUN_SERVERS` env var overrides this.
    #[arg(long)]
    pub stun_servers: Option<String>,
    /// The domain hosted workspaces live one label under, with a leading dot, e.g.
    /// ".work.avarok.net". Required; `INTERNAL_SERVICE_TENANT_HOST_SUFFIX` env var overrides this.
    #[arg(long)]
    pub tenant_host_suffix: Option<String>,
    /// When a direct P2P route is trusted and when it is demoted to the server relay, e.g.
    /// "probe_interval_ms=2000,probe_timeout_ms=10000,ack_timeout_ms=10000".
    /// Required; `INTERNAL_SERVICE_DIRECT_PATH` env var overrides this.
    #[arg(long)]
    pub direct_path: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::error::ErrorKind;

    fn parsed(args: &[&str]) -> Result<Options, clap::Error> {
        Options::try_parse_from(std::iter::once(&"internal-service").chain(args))
    }

    #[test]
    fn every_option_is_read_from_its_long_name() {
        let options = parsed(&[
            "--bind",
            "127.0.0.1:4000",
            "--dangerous",
            "true",
            "--backend",
            "filesystem",
            "--data-dir",
            "/var/lib/agent",
            "--stun-servers",
            "a:1,b:2,c:3",
            "--tenant-host-suffix",
            ".work.example.net",
            "--direct-path",
            "probe_interval_ms=2000",
        ])
        .unwrap();
        assert_eq!(options.bind, "127.0.0.1:4000".parse().unwrap());
        assert_eq!(options.dangerous, Some(true));
        assert_eq!(options.backend.as_deref(), Some("filesystem"));
        assert_eq!(options.data_dir, Some(PathBuf::from("/var/lib/agent")));
        assert_eq!(options.stun_servers.as_deref(), Some("a:1,b:2,c:3"));
        assert_eq!(
            options.tenant_host_suffix.as_deref(),
            Some(".work.example.net")
        );
        assert_eq!(
            options.direct_path.as_deref(),
            Some("probe_interval_ms=2000")
        );
    }

    #[test]
    fn the_short_names_work_and_what_is_not_given_stays_unset() {
        let options = parsed(&["-b", "127.0.0.1:1", "-d", "false"]).unwrap();
        assert_eq!(options.dangerous, Some(false));
        assert!(options.backend.is_none() && options.data_dir.is_none());
        assert!(options.stun_servers.is_none() && options.tenant_host_suffix.is_none());
        assert!(options.direct_path.is_none());
    }

    #[test]
    fn the_address_is_required_and_the_version_can_be_asked_for() {
        let kind = |args: &[&str]| parsed(args).unwrap_err().kind();
        assert_eq!(kind(&[]), ErrorKind::MissingRequiredArgument);
        assert_eq!(kind(&["--bind", "nowhere"]), ErrorKind::ValueValidation);
        assert_eq!(kind(&["--version"]), ErrorKind::DisplayVersion);
    }
}
