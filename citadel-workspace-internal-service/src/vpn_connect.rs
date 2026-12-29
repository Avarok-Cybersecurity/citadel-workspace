//! `citadel-agent --connect-vpn`, alone on the command line: the VPN switch of a desktop without a
//! panel. The Linux applications-menu entry runs it through the launcher, which shows what it prints
//! as a notification. It asks the running agent for what the panel's switch asks (`NoticeSetVpn`),
//! so one click does the same everywhere.
//!
//! The launcher that started the agent left where it listens and its token in `AGENT_FILE`, in the
//! folder only this person can read, and gone when they sign out of the computer.

use citadel_internal_service_connector::io_interface::websockets::WebSocketClient;
use citadel_internal_service_types::{
    InternalServicePayload, InternalServiceRequest, InternalServiceResponse, TrayVpn,
};
use std::future::Future;
use std::net::SocketAddr;
use std::path::Path;
use std::time::Duration;
use uuid::Uuid;

const CONNECT_VPN: &str = "--connect-vpn";
/// In `$XDG_RUNTIME_DIR`: a line with the agent's address and a line with its token.
const AGENT_FILE: &str = "citadel-agent/notices";

const NOT_RUNNING: &str = "Citadel Agent isn't running. Open it, then try again.";
/// It runs, and was started without the launcher, or could not say how its VPN stands.
const NOT_TAKEN: &str = "Citadel Agent did not take this. Turn the VPN on in Citadel.";
const NO_VPN: &str = "This Citadel Agent has no VPN.";

/// How often a VPN that is connecting is looked at, and for how long before that is what is said.
const EVERY: Duration = Duration::from_secs(1);
const LOOKS: usize = 30;
/// Longer than the agent takes to save the setting and to ask the VPN's helper.
const ANSWERED_WITHIN: Duration = Duration::from_secs(30);

/// Ends the process if this start is the command.
pub(crate) fn run_if_requested() {
    let mut args = std::env::args_os().skip(1);
    if args.next().is_none_or(|arg| arg != CONNECT_VPN) || args.next().is_some() {
        return;
    }
    let folder = std::env::var_os("XDG_RUNTIME_DIR");
    let told = match folder.and_then(|folder| agent(&Path::new(&folder).join(AGENT_FILE))) {
        Some((address, token)) => through(address, token),
        None => Err(NOT_RUNNING.to_owned()),
    };
    match told {
        Ok(told) => {
            println!("{told}");
            std::process::exit(0)
        }
        Err(told) => {
            eprintln!("{told}");
            std::process::exit(1)
        }
    }
}

/// Where the agent listens, and its token.
fn agent(file: &Path) -> Option<(SocketAddr, String)> {
    let written = std::fs::read_to_string(file).ok()?;
    let (address, token) = written.trim_end().split_once('\n')?;
    let address: SocketAddr = address.parse().ok()?;
    (address.ip().is_loopback() && !token.is_empty()).then(|| (address, token.to_owned()))
}

#[tokio::main(flavor = "current_thread")]
async fn through(address: SocketAddr, token: String) -> Result<String, String> {
    let ask = |set| ask(address, token.clone(), set);
    connected(ask, || tokio::time::sleep(EVERY)).await
}

/// Turns the VPN on, and says how it stands once it is on or something stops it.
async fn connected<A, W>(
    ask: impl Fn(Option<bool>) -> A,
    wait: impl Fn() -> W,
) -> Result<String, String>
where
    A: Future<Output = Result<TrayVpn, String>>,
    W: Future<Output = ()>,
{
    let mut shown = ask(Some(true)).await?;
    for _ in 0..LOOKS {
        if !shown.available {
            return Err(NO_VPN.to_owned());
        }
        if let Some(why) = shown.refused {
            return Err(why);
        }
        if !shown.connecting {
            break;
        }
        wait().await;
        shown = ask(None).await?;
    }
    Ok(match shown.account {
        Some(account) => format!("{} ({account})", shown.line),
        None => shown.line,
    })
}

/// One question to the agent, on a connection of its own.
async fn ask(address: SocketAddr, token: String, set: Option<bool>) -> Result<TrayVpn, String> {
    let request_id = Uuid::new_v4();
    let request = match set {
        Some(enabled) => InternalServiceRequest::NoticeSetVpn {
            request_id,
            token,
            enabled,
        },
        None => InternalServiceRequest::NoticeVpn { request_id, token },
    };
    let answered = tokio::time::timeout(ANSWERED_WITHIN, answer(address, request)).await;
    let answered = answered.ok().and_then(|answered| {
        let failed =
            |why| tracing::warn!(target: "citadel", "[VPN] no answer from the agent: {why}");
        answered.map_err(failed).ok()
    });
    let taken = answered.ok_or(NOT_RUNNING)?;
    taken.ok_or_else(|| NOT_TAKEN.to_owned())
}

/// The agent's answer; none where it refuses the question.
async fn answer(
    address: SocketAddr,
    request: InternalServiceRequest,
) -> Result<Option<TrayVpn>, Box<dyn std::error::Error>> {
    let mut agent = WebSocketClient::connect(address).await?;
    agent.send(InternalServicePayload::Request(request)).await?;
    loop {
        match agent
            .receive()
            .await?
            .ok_or("the agent ended the connection")?
        {
            InternalServicePayload::Response(InternalServiceResponse::NoticeVpn(shown)) => {
                return Ok(Some(shown))
            }
            InternalServicePayload::Response(InternalServiceResponse::NoticeFailure(why)) => {
                tracing::warn!(target: "citadel", "[VPN] the agent refused: {}", why.message);
                return Ok(None);
            }
            _ => {}
        }
    }
}

#[cfg(test)]
#[path = "vpn_connect_tests.rs"]
mod tests;
