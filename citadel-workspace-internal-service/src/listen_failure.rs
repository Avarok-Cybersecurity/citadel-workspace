//! A listener the agent could not open, named by transport and address, with what a person can
//! do about it. Both browser listeners share one port number (TCP for the native path and the
//! legacy bridge, UDP for WebTransport), so "the port is taken" alone does not say which, or why.
//!
//! On Windows a bind refused with WSAEACCES (10013, `PermissionDenied`) almost always means the
//! port sits inside a range Windows reserves for Hyper-V, WSL or Docker; another program holding
//! the port exclusively gives the same code. Neither is another copy of this agent, which is the
//! only case `AddrInUse` on TCP means (shell_menu::failure_message).

use std::error::Error;
use std::fmt;
use std::io::{self, ErrorKind};
use std::net::SocketAddr;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Transport {
    Tcp,
    Udp,
}

impl Transport {
    fn name(self) -> &'static str {
        match self {
            Transport::Tcp => "tcp",
            Transport::Udp => "udp",
        }
    }
}

#[derive(Debug)]
pub(crate) struct ListenFailure {
    pub transport: Transport,
    pub addr: SocketAddr,
    pub source: io::Error,
    /// Ports of the same transport refused before this one (wt_port.rs), in the order tried.
    pub refused_first: Vec<u16>,
}

impl ListenFailure {
    pub fn new(transport: Transport, addr: SocketAddr, source: io::Error) -> Self {
        Self {
            transport,
            addr,
            source,
            refused_first: Vec::new(),
        }
    }

    /// The same failure, after `ports` were refused first.
    pub fn after_refusals(mut self, ports: Vec<u16>) -> Self {
        self.refused_first = ports;
        self
    }

    /// Another copy of this agent already has the port: the only case that is not a fault.
    pub fn is_another_agent(&self) -> bool {
        self.transport == Transport::Tcp && self.source.kind() == ErrorKind::AddrInUse
    }
}

impl fmt::Display for ListenFailure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let proto = self.transport.name();
        let port = self.addr.port();
        write!(
            f,
            "Citadel Agent cannot listen on {proto} port {port} ({}): ",
            self.addr
        )?;
        match self.source.kind() {
            ErrorKind::PermissionDenied => write!(
                f,
                "the system refused access to it ({}). On Windows this usually means the port is \
                 inside a range Windows reserves for Hyper-V, WSL or Docker, or another program \
                 holds it exclusively. List the reserved ranges with \
                 `netsh interface ipv4 show excludedportrange protocol={proto}` and the programs \
                 using it with `netstat -ano -p {proto}`.",
                self.source
            )?,
            ErrorKind::AddrInUse => write!(
                f,
                "another program is already using it ({}). Find it with `netstat -ano -p {proto}` \
                 (Windows) or `lsof -nP -i {proto}:{port}` (macOS, Linux).",
                self.source
            )?,
            _ => write!(f, "{}.", self.source)?,
        }
        if !self.refused_first.is_empty() {
            let ports: Vec<String> = self.refused_first.iter().map(u16::to_string).collect();
            write!(
                f,
                " Before it, {proto} ports {} were refused.",
                ports.join(", ")
            )?;
        }
        write!(
            f,
            " Pages reach the agent on this port, so it cannot run without it."
        )
    }
}

impl Error for ListenFailure {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        Some(&self.source)
    }
}
