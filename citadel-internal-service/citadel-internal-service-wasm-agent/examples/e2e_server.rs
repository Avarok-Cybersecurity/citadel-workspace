//! The server the in-page agent's E2E signs in to (e2e/run.mjs): the agent's own test server
//! (post-quantum sign-in, which issues the recovery phrase the agent requires of a
//! registration), with a WebSocket listener, the only transport a browser has. It issues resume
//! credentials of up to an hour, which the agent keeps across a reload (e2e/persist.mjs). It names
//! its WebSocket listener as the URL browsers reach it at, so an account the installed agent made
//! over TCP can be continued in a browser (e2e/handover.mjs); `--no-web-endpoint` names none.
//!
//! Usage: cargo run -p citadel-internal-service-wasm-agent --example e2e_server -- <tcp> <ws> [--no-web-endpoint]

use citadel_internal_service_test_common::pq::pq_server_misc;
use citadel_internal_service_test_common::server_test_node_on_listener;
use citadel_sdk::prefabs::server::empty::EmptyKernel;
use citadel_sdk::prelude::*;
use std::net::SocketAddr;
use std::time::Duration;

/// The longest resume credential this server issues.
const RESUME_MAX_LIFETIME: Duration = Duration::from_secs(3_600);

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    citadel_sdk::logging::setup_log();
    let mut args = std::env::args().skip(1);
    let (Some(tcp), Some(ws)) = (args.next(), args.next()) else {
        return Err("usage: e2e_server <tcp addr> <ws addr>".into());
    };
    let ws: SocketAddr = ws.parse()?;
    let web_endpoint = match args.next().as_deref() {
        None => Some(WebSocketEndpoint::parse(&format!("ws://{ws}/"))?),
        Some("--no-web-endpoint") => None,
        Some(other) => return Err(format!("unknown argument {other}").into()),
    };
    let resume = ResumePolicy::new(RESUME_MAX_LIFETIME)?;
    let mut misc = pq_server_misc();
    misc.pq_sign_in = misc.pq_sign_in.map(|settings| settings.with_resume(resume));
    let listener = std::net::TcpListener::bind(tcp.parse::<SocketAddr>()?)?;
    let (node, tcp) = server_test_node_on_listener(
        EmptyKernel::<StackedRatchet>::default(),
        listener,
        |builder| {
            let _ = builder
                .with_server_misc_settings(misc)
                .with_websocket_listener(ws)
                // A post-quantum server never runs Argon2; zero lanes would fail if it did.
                .with_server_argon_settings(ArgonDefaultServerSettings {
                    lanes: 0,
                    ..Default::default()
                });
            if let Some(endpoint) = web_endpoint {
                let _ = builder.with_web_endpoint(endpoint);
            }
        },
    );
    println!("e2e server: tcp {tcp}, ws {ws}");
    node.await?;
    Ok(())
}
