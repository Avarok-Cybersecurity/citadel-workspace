use citadel_wt_edge::settings::Settings;
use tokio::signal::unix::{signal, SignalKind};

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
    let reloader = bound.edge.reloader();
    let mut hangup = signal(SignalKind::hangup()).unwrap_or_else(|e| fail(&e.to_string()));
    // `systemctl reload wt-edge` after a renewed certificate is installed: new connections get
    // it, open sessions keep theirs, and a bad file leaves the old certificate in place.
    let reload = async {
        while hangup.recv().await.is_some() {
            match reloader.reload() {
                Ok(()) => log::info!("certificate reloaded"),
                Err(err) => log::error!("certificate NOT reloaded, the previous one stays: {err}"),
            }
        }
    };
    tokio::select! {
        () = bound.edge.run() => {}
        () = citadel_wt_edge::status::serve(bound.status, bound.shared) => {}
        () = reload => {}
    }
}

fn fail(reason: &str) -> ! {
    eprintln!("citadel-wt-edge: {reason}");
    std::process::exit(2)
}
