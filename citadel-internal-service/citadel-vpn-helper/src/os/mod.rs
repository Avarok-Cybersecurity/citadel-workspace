//! The machine, per OS: the [`crate::ports::Os`] each helper runs on, and the journal's file.
//! System interfaces are reached through their tools by absolute path, with arguments built from
//! checked numbers, addresses and names, never through a shell (11 §11.3).

pub mod journal_file;
pub mod parse;
pub mod parse_routes;
pub mod tool;
pub mod watch;

#[cfg(target_os = "linux")]
pub mod linux;
#[cfg(target_os = "linux")]
mod linux_dns;
#[cfg(target_os = "linux")]
pub mod linux_share;
#[cfg(target_os = "macos")]
pub mod macos;
#[cfg(target_os = "macos")]
mod macos_dns;

/// The address and prefix as the tools write them.
pub(crate) fn cidr(addr: std::net::IpAddr, prefix: u8) -> String {
    format!("{addr}/{prefix}")
}
