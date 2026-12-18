//! The DNS suffix hosted workspaces live under, which the agent dials as `wss://<host>/`.
//!
//! A hosted workspace is one label directly under this suffix (`acme` under `.work.avarok.net`).
//! It used to be a constant, so a staging agent could only ever treat production hosts as
//! hosted. Each deployment's agent now names its own (`.work.avarok.net` for production,
//! `.staging.avarok.net` for staging), and the agent refuses to start until it has: a built-in
//! one would be production's, silently, on every agent that was not.

/// The environment variable that overrides [`TENANT_HOST_SUFFIX_FLAG`].
pub const TENANT_HOST_SUFFIX_ENV: &str = "INTERNAL_SERVICE_TENANT_HOST_SUFFIX";
/// The command-line flag the binaries accept the suffix on.
pub const TENANT_HOST_SUFFIX_FLAG: &str = "--tenant-host-suffix";

const MAX_DNS_NAME_LEN: usize = 253;
const MAX_DNS_LABEL_LEN: usize = 63;

/// A validated suffix: a leading dot, then a lowercase DNS name of at least two labels.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TenantHostSuffix(String);

impl TenantHostSuffix {
    /// Resolve the suffix from env + CLI. Env wins, as for the STUN servers and the origin
    /// allowlist. Empty strings are unset: a blank `.env` entry arrives as `Some("")`.
    pub fn resolve(env_spec: Option<&str>, cli_spec: Option<&str>) -> Result<Self, String> {
        let spec = env_spec
            .filter(|s| !s.is_empty())
            .or(cli_spec.filter(|s| !s.is_empty()));

        let Some(spec) = spec else {
            return Err(format!(
                "no tenant host suffix configured. Pass {TENANT_HOST_SUFFIX_FLAG} (or set \
                 {TENANT_HOST_SUFFIX_ENV}) to the domain hosted workspaces live under, with a \
                 leading dot, e.g. \".work.avarok.net\"."
            ));
        };

        Self::parse(spec).map_err(|why| format!("invalid {TENANT_HOST_SUFFIX_FLAG}: {why}"))
    }

    /// Parse `.name.tld`. Surrounding whitespace is trimmed; anything else is taken as given,
    /// so an uppercase letter, a port, a path or an empty label is refused rather than mended.
    pub fn parse(spec: &str) -> Result<Self, String> {
        let spec = spec.trim();
        let Some(name) = spec.strip_prefix('.') else {
            return Err(format!(
                "{spec:?} has no leading dot; give the suffix as \".work.avarok.net\""
            ));
        };
        if name.is_empty() || name.len() > MAX_DNS_NAME_LEN {
            return Err(format!("{spec:?} is not a DNS name"));
        }
        let labels: Vec<&str> = name.split('.').collect();
        if labels.len() < 2 {
            return Err(format!(
                "{spec:?} is a single label; a tenant domain has at least two"
            ));
        }
        if let Some(bad) = labels.iter().find(|label| !is_label(label)) {
            return Err(format!(
                "{spec:?} has an invalid label {bad:?} (lowercase letters, digits and inner \
                 hyphens only)"
            ));
        }
        Ok(Self(spec.to_string()))
    }

    /// The suffix, leading dot included.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The single label `lower_host` has directly under this suffix, if it is a tenant host.
    pub(crate) fn tenant_label<'a>(&self, lower_host: &'a str) -> Option<&'a str> {
        lower_host
            .strip_suffix(self.0.as_str())
            .filter(|label| is_label(label))
    }
}

/// One DNS label: lowercase letters, digits and inner hyphens, at most 63 bytes.
pub(crate) fn is_label(label: &str) -> bool {
    !label.is_empty()
        && label.len() <= MAX_DNS_LABEL_LEN
        && label
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !label.starts_with('-')
        && !label.ends_with('-')
}

/// The suffix this crate's own unit tests build kernels with: production's, which none of them
/// dials (they reach their servers by address or URL). The kernel requires one, so they state it.
#[cfg(test)]
pub(crate) fn for_tests() -> TenantHostSuffix {
    TenantHostSuffix::parse(".work.avarok.net").expect("the test suffix is valid")
}

#[cfg(test)]
#[path = "tenant_host_tests.rs"]
mod tests;
