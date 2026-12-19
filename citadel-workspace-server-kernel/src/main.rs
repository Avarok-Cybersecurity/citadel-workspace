use citadel_logging::{info, setup_log};
use citadel_workspace_server_kernel::config::ServerConfig;
use citadel_workspace_server_kernel::kernel::server_identity::key_file::init_server_key;
use citadel_workspace_server_kernel::kernel::sign_in::native::init_sign_in_seed;
use clap::Parser;
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Parser)]
#[command(
    name = "citadel-service-bin",
    about = "Used for running a local service for citadel applications"
)]
pub struct Options {
    #[arg(
        short,
        long,
        required_unless_present_any = ["init_sign_in_seed", "init_server_key"]
    )]
    config: Option<PathBuf>,
    /// Create a new post-quantum sign-in seed at this absolute path (mode 0600) and exit. Refuses
    /// to replace one: a new seed locks out every post-quantum account. Run it once, before the
    /// first start; kernel.toml's [sign_in] oprf_seed_file names the same path.
    #[arg(long, conflicts_with_all = ["config", "init_server_key"])]
    init_sign_in_seed: Option<PathBuf>,
    /// Create this server's identity key seed at this absolute path (mode 0600) and exit.
    /// Refuses to replace one: a new key makes every client that pinned this server refuse it.
    /// Run it once, before the first start; kernel.toml's [identity] server_key_file names it.
    #[arg(long, conflicts_with = "config")]
    init_server_key: Option<PathBuf>,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    setup_log();
    citadel_workspace_server_kernel::tls_provider::install()?;

    // Log startup information for observability
    info!(target: "citadel_workspace_server_kernel",
        version = env!("CARGO_PKG_VERSION"),
        "Citadel Workspace Server starting"
    );

    let options = Options::parse();

    if let Some(seed) = options.init_sign_in_seed {
        init_sign_in_seed(&seed)?;
        info!(target: "citadel_workspace_server_kernel", "Created a new sign-in seed at {}", seed.display());
        return Ok(());
    }
    if let Some(key) = options.init_server_key {
        init_server_key(&key)?;
        info!(target: "citadel_workspace_server_kernel", "Created a new server key seed at {}", key.display());
        return Ok(());
    }
    let config_path = options
        .config
        .ok_or("--config is required unless --init-sign-in-seed or --init-server-key is given")?;

    let config_content = fs::read_to_string(&config_path)
        .map_err(|e| format!("Failed to read config file {:?}: {}", config_path, e))?;

    let mut config: ServerConfig = toml::from_str(&config_content)
        .map_err(|e| format!("Failed to parse config file {:?}: {}", config_path, e))?;

    // Environment variable override for workspace master password (preferred over config file)
    if let Ok(env_password) = std::env::var("WORKSPACE_MASTER_PASSWORD") {
        if !env_password.is_empty() {
            config.workspace_master_password = env_password;
        }
    }

    // Validate master password is set AND not the `.env.example`
    // placeholder. The placeholder is deliberately unguessable but it
    // IS non-empty, so the previous `is_empty()` check let it through —
    // any operator who copied .env.example without editing would have
    // deployed with a known string. The marker `__CHANGE_ME__` is the
    // contract: anything containing it is the unedited template.
    let password = &config.workspace_master_password;
    if password.is_empty() {
        return Err("workspace_master_password is required. Set via WORKSPACE_MASTER_PASSWORD env var or in kernel.toml".into());
    }
    if password.contains("__CHANGE_ME__") {
        return Err(
            "workspace_master_password is still set to the .env.example placeholder. \
             Replace it with a real value, e.g. `openssl rand -hex 32`."
                .into(),
        );
    }

    info!(?config, "Loaded server configuration");

    // Get the directory containing the config file for resolving relative paths
    let config_base_path = config_path.parent();

    citadel_workspace_server_kernel::run_server_with_base_path(config, config_base_path).await?;

    Ok(())
}

#[cfg(test)]
mod options_tests {
    use super::Options;
    use clap::{error::ErrorKind, CommandFactory, Parser};

    #[test]
    fn the_definition_is_well_formed() {
        Options::command().debug_assert();
    }

    #[test]
    fn a_seed_or_key_is_created_without_a_config() {
        let seed = Options::try_parse_from(["bin", "--init-sign-in-seed", "/s"]).unwrap();
        assert_eq!(seed.init_sign_in_seed.as_deref(), Some("/s".as_ref()));
        let key = Options::try_parse_from(["bin", "--init-server-key", "/k"]).unwrap();
        assert_eq!(key.init_server_key.as_deref(), Some("/k".as_ref()));
    }

    #[test]
    fn a_config_is_required_otherwise() {
        let error = Options::try_parse_from(["bin"]).unwrap_err();
        assert_eq!(error.kind(), ErrorKind::MissingRequiredArgument);
        let config = Options::try_parse_from(["bin", "-c", "/kernel.toml"]).unwrap();
        assert_eq!(config.config.as_deref(), Some("/kernel.toml".as_ref()));
    }

    #[test]
    fn a_config_and_an_init_flag_conflict() {
        for flag in ["--init-sign-in-seed", "--init-server-key"] {
            let error = Options::try_parse_from(["bin", "--config", "/c", flag, "/x"]).unwrap_err();
            assert_eq!(error.kind(), ErrorKind::ArgumentConflict, "{flag}");
        }
        let error = Options::try_parse_from([
            "bin",
            "--init-sign-in-seed",
            "/s",
            "--init-server-key",
            "/k",
        ])
        .unwrap_err();
        assert_eq!(error.kind(), ErrorKind::ArgumentConflict);
    }
}
