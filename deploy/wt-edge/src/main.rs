use citadel_wt_edge::settings::Settings;

#[tokio::main]
async fn main() {
    env_logger::init();
    let settings = match Settings::from_vars(|name| std::env::var(name).ok()) {
        Ok(settings) => settings,
        Err(err) => fail(&err),
    };
    log::info!("starting with {settings:?}");
    let tls = citadel_wt_edge::upstream::client_tls().unwrap_or_else(|e| fail(&e));
    let bound = citadel_wt_edge::bind(settings, tls)
        .await
        .unwrap_or_else(|e| fail(&e));
    match bound.edge.local_addr() {
        Ok(addr) => log::info!("relaying WebTransport on udp {addr}"),
        Err(err) => fail(&err.to_string()),
    }
    tokio::select! {
        () = bound.edge.run() => {}
        () = citadel_wt_edge::status::serve(bound.status, bound.shared) => {}
    }
}

fn fail(reason: &str) -> ! {
    eprintln!("citadel-wt-edge: {reason}");
    std::process::exit(2)
}
