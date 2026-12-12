//! The server the in-page agent's E2E signs in to (e2e/run.mjs): the agent's own test server
//! (post-quantum sign-in, which issues the recovery phrase the agent requires of a
//! registration), with a WebSocket listener, the only transport a browser has. It issues resume
//! credentials of up to an hour, which the agent keeps across a reload (e2e/persist.mjs). It names
//! its WebSocket listener as the URL browsers reach it at, so an account the installed agent made
//! over TCP can be continued in a browser (e2e/handover.mjs); `--no-web-endpoint` names none.
//! `--no-media-on-relay` keeps calls off the server relay, as the workspace servers do, so a call
//! needs a direct or TURN path.
//!
//! Usage: cargo run -p citadel-internal-service-wasm-agent --example e2e_server -- <tcp> <ws> [--no-web-endpoint] [--no-media-on-relay]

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
    let (mut web_endpoint, mut relay_policy) = (
        Some(WebSocketEndpoint::parse(&format!("ws://{ws}/"))?),
        None,
    );
    for arg in args {
        match arg.as_str() {
            "--no-web-endpoint" => web_endpoint = None,
            "--no-media-on-relay" => relay_policy = Some(no_media_on_relay()?),
            other => return Err(format!("unknown argument {other}").into()),
        }
    }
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
            if let Some(policy) = relay_policy {
                let _ = builder.with_path_policy(policy);
            }
        },
    );
    println!("e2e server: tcp {tcp}, ws {ws}");
    node.await?;
    Ok(())
}

/// The test servers' policy, with media taken off the server relay.
fn no_media_on_relay() -> Result<PathPolicy, Box<dyn std::error::Error>> {
    let base = citadel_sdk::test_common::localhost_path_policy();
    let rules = base
        .rules()
        .iter()
        .map(|rule| PathRule {
            classes: if rule.kind == PathKind::ServerRelay {
                PathClasses::of(&[PathClass::Control, PathClass::Msg, PathClass::File])
            } else {
                rule.classes
            },
            ..*rule
        })
        .collect();
    Ok(PathPolicy::new(rules, PathClasses::NONE)?)
}
