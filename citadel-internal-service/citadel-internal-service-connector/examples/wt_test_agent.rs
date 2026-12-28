//! The agent's WebTransport listener and certificate driver, with nothing behind them but an
//! echo, on a schedule measured in seconds: what the real-browser checks drive to see rotation
//! with overlap without waiting a week. Production code throughout; only the schedule differs,
//! and it is passed in, as `PRODUCTION` is by the agent.
//!
//!   wt_test_agent <port> <allowed origin> <switch after s>
//!
//! Prints one JSON line per served set: {"link":"<port>.<hash>","hashes":[...]}.
use citadel_internal_service_connector::io_interface::local_owner::{
    ConnectionOwner, CONNECTION_OWNER_ENV,
};
use citadel_internal_service_connector::io_interface::origin_policy::OriginPolicy;
use citadel_internal_service_connector::io_interface::webtransport::certs::driver::{
    now_unix, CertDriver,
};
use citadel_internal_service_connector::io_interface::webtransport::certs::hex;
use citadel_internal_service_connector::io_interface::webtransport::certs::schedule::Schedule;
use citadel_internal_service_connector::io_interface::webtransport::certs::store::MemoryCertStore;
use citadel_internal_service_connector::io_interface::webtransport::WebTransportInterface;
use citadel_internal_service_connector::io_interface::IOInterface;
use futures::{SinkExt, StreamExt};
use std::sync::Arc;
use std::time::Duration;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    let [_, port, origin, switch] = args.as_slice() else {
        return Err("usage: wt_test_agent <port> <allowed origin> <switch after s>".into());
    };
    let schedule = Schedule::new(Duration::from_secs(switch.parse()?))?;
    let port: u16 = port.parse()?;
    let (driver, certs) = CertDriver::start(
        Arc::new(MemoryCertStore::default()),
        schedule,
        port,
        now_unix(),
    )?;
    let mut watched = certs.clone();
    tokio::spawn(async move {
        loop {
            let set = watched.borrow_and_update().clone();
            let hashes: Vec<String> = set.hashes().iter().map(hex).collect();
            println!(
                "{}",
                serde_json::json!({"link": format!("{port}.{}", hashes[0]), "hashes": hashes})
            );
            if watched.changed().await.is_err() {
                return;
            }
        }
    });
    tokio::spawn(driver.run());
    let whose = std::env::var(CONNECTION_OWNER_ENV).ok();
    let owners = ConnectionOwner::resolve(whose.as_deref(), None)?.check()?;
    let mut iface = WebTransportInterface::bind(port, OriginPolicy::parse(origin)?, owners, certs, std::sync::Arc::new(citadel_internal_service_connector::io_interface::webtransport::tls::tls_rustls::crypto::aws_lc_rs::default_provider()))?;
    while let Some((mut sink, mut stream)) = iface.next_connection().await {
        tokio::spawn(async move {
            while let Some(Ok(payload)) = stream.next().await {
                if sink.send(payload).await.is_err() {
                    return;
                }
            }
        });
    }
    Ok(())
}
