//! The shipped agent's logging.
//!
//! `citadel_logging::setup_log()` reads only `RUST_LOG`, falls back to errors, and prints no
//! timestamps. The installed app sets no `RUST_LOG`, so a session the agent lost to a failed
//! reconnect left no reason in the user's log, and nothing said when (found live 2026-09-29).

use citadel_internal_service::telemetry::{TelemetryCollector, TelemetryLayer};
use std::sync::Arc;
use tracing_appender::non_blocking::{NonBlocking, NonBlockingBuilder, WorkerGuard};
use tracing_subscriber::filter::LevelFilter;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{EnvFilter, Layer};

/// Log lines held for the writer thread before new ones are dropped.
///
/// Lines are written on a thread of their own. Written on the runtime, a log sink that drains
/// slowly stalled every task: the fable lane measured 48/48 messaging runs failing with trace
/// logging behind a 20 KB/s reader, 0/48 with the same logging to a fast sink (2026-09-29). A
/// stalled agent loses its sessions; a dropped log line loses a log line. Explicit, because the
/// crate's default is an unstated 128,000.
pub const LOG_QUEUE_LINES: usize = 16_384;

/// A writer that never blocks its caller: lines queue for a background thread, and past
/// `queue_lines` the newest are dropped. Keep the guard for the life of the process; dropping it
/// flushes and stops the thread.
pub fn non_blocking_writer<W>(sink: W, queue_lines: usize) -> (NonBlocking, WorkerGuard)
where
    W: std::io::Write + Send + 'static,
{
    NonBlockingBuilder::default()
        .lossy(true)
        .buffered_lines_limit(queue_lines)
        .finish(sink)
}

/// What the shipped agent logs when `RUST_LOG` is unset: errors, plus the reconnect path at info
/// (`citadel_internal_service::RECONNECT_LOG_TARGET`) and the supervisor's dials and their
/// outcomes (`citadel::supervisor`, a handful of lines per lost peer): without them a log could
/// not say whether a stuck peer was redialled at all. One place for every platform: the Windows
/// start-at-login entry cannot set environment variables. Owner-approved default, 2026-09-29;
/// the supervisor added 2026-12-20, refused local connections 2026-12-25 (at most a line a
/// minute for each kind) and lent account records (a line for each connection and its outcome).
pub const SHIPPED_LOG_FILTER: &str = "error,citadel::reconnect=info,citadel::supervisor=info,\
    citadel::connection_owner=info,citadel::account_records=info";

/// The filter directives to use: `RUST_LOG` when it is set, the shipped filter otherwise.
/// A `RUST_LOG` that does not parse is an error, not a silent fallback.
pub fn filter_directives(rust_log: Option<&str>) -> Result<String, String> {
    let directives: &str = match rust_log {
        Some(value) if !value.trim().is_empty() => value,
        _ => SHIPPED_LOG_FILTER,
    };
    EnvFilter::try_new(directives)
        .map(|_| directives.to_owned())
        .map_err(|err| format!("RUST_LOG={directives:?} is not a valid log filter: {err}"))
}

/// What the telemetry layer sees, whatever `RUST_LOG` says: the shipped filter prints errors
/// only, and the collector captures warnings too. Each layer has its own filter, so neither
/// widens or narrows the other.
pub const TELEMETRY_LOG_LEVEL: LevelFilter = LevelFilter::WARN;

/// Installs the panic hook `setup_log()` installs, then a timestamped subscriber writing through
/// `non_blocking_writer`, beside `telemetry`'s layer. The returned guard must be held until the
/// process ends.
pub fn install(telemetry: Arc<TelemetryCollector>) -> Result<WorkerGuard, String> {
    std::panic::set_hook(Box::new(|info| {
        // Straight to stderr as well: `exit` below skips destructors, so a line only queued for
        // the writer thread would be lost with the one message that explains the exit.
        eprintln!("Panic occurred: {info}");
        citadel_logging::error!(target: "citadel", "Panic occurred: {info}");
        // No console to read the line above, and the process is about to end: say so in a dialog.
        #[cfg(windows)]
        crate::windows_shell::report_fatal(&std::io::Error::other(format!(
            "Panic occurred: {info}"
        )));
        std::process::exit(1);
    }));
    let rust_log: Option<String> = std::env::var("RUST_LOG").ok();
    let directives: String = filter_directives(rust_log.as_deref())?;
    let (writer, guard) = non_blocking_writer(std::io::stdout(), LOG_QUEUE_LINES);
    subscriber(&directives, writer, telemetry)
        .try_init()
        .map_err(|err| format!("could not install the log subscriber: {err}"))?;
    Ok(guard)
}

/// The printed log, filtered by `directives`, beside the telemetry layer at its own level.
pub fn subscriber<W>(
    directives: &str,
    writer: W,
    telemetry: Arc<TelemetryCollector>,
) -> impl tracing::Subscriber + Send + Sync
where
    W: for<'w> tracing_subscriber::fmt::MakeWriter<'w> + Send + Sync + 'static,
{
    let printed = tracing_subscriber::fmt::layer()
        .with_target(true)
        .with_writer(writer)
        .with_filter(EnvFilter::new(directives));
    let captured = TelemetryLayer::new(telemetry).with_filter(TELEMETRY_LOG_LEVEL);
    tracing_subscriber::registry().with(printed).with(captured)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_unset_or_blank_rust_log_uses_the_shipped_filter() {
        assert_eq!(filter_directives(None).as_deref(), Ok(SHIPPED_LOG_FILTER));
        assert_eq!(
            filter_directives(Some("  ")).as_deref(),
            Ok(SHIPPED_LOG_FILTER)
        );
    }

    #[test]
    fn a_set_rust_log_wins() {
        assert_eq!(
            filter_directives(Some("citadel=debug")).as_deref(),
            Ok("citadel=debug")
        );
    }

    #[test]
    fn an_invalid_rust_log_is_an_error_not_a_fallback() {
        assert!(filter_directives(Some("citadel=nonsense-level")).is_err());
    }

    #[test]
    fn the_shipped_filter_parses() {
        assert!(EnvFilter::try_new(SHIPPED_LOG_FILTER).is_ok());
    }

    /// The connector logs whose connections are taken through the `log` crate, which reaches
    /// the printed log over a bridge that is installed once per process. So this runs the test
    /// below alone in a process of its own, and reads what that printed.
    #[test]
    fn the_shipped_filter_prints_whose_connections_are_taken() {
        let alone = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--ignored", "--nocapture", "--exact"])
            .arg("log_setup::tests::takes_any_users_connections_with_the_shipped_log")
            .env_remove("RUST_LOG")
            .output()
            .unwrap();
        let printed = String::from_utf8_lossy(&alone.stdout);
        assert!(alone.status.success(), "{alone:?}");
        assert!(
            printed.contains("citadel::connection_owner") && printed.contains("any-user"),
            "{printed}"
        );
    }

    #[test]
    #[ignore = "installs this process's log; the test above runs it"]
    fn takes_any_users_connections_with_the_shipped_log() {
        use citadel_internal_service::local_owner::ConnectionOwner;
        let (telemetry, _) = crate::telemetry::build("0", "test").unwrap();
        let guard = install(telemetry).unwrap();
        ConnectionOwner::AnyUser.check().unwrap();
        drop(guard);
    }

    /// A sink whose first write blocks until released: a log reader that stopped draining.
    struct StuckSink {
        entered: std::sync::mpsc::Sender<()>,
        release: Option<std::sync::mpsc::Receiver<()>>,
    }

    impl std::io::Write for StuckSink {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            if let Some(release) = self.release.take() {
                let _ = self.entered.send(());
                let _ = release.recv();
            }
            Ok(buf.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn a_log_sink_that_stops_draining_does_not_stop_the_logger() {
        let (entered_tx, entered_rx) = std::sync::mpsc::channel();
        let (release_tx, release_rx) = std::sync::mpsc::channel();
        let sink = StuckSink {
            entered: entered_tx,
            release: Some(release_rx),
        };
        let (writer, guard) = non_blocking_writer(sink, 4);
        let subscriber = tracing_subscriber::fmt().with_writer(writer).finish();
        let (returned_tx, returned_rx) = std::sync::mpsc::channel();
        let logger = std::thread::spawn(move || {
            tracing::subscriber::with_default(subscriber, || {
                // More lines than the queue holds, while the sink is stuck on the first.
                for i in 0..64 {
                    tracing::error!("line {i}");
                }
            });
            let _ = returned_tx.send(());
        });
        entered_rx
            .recv()
            .expect("the writer thread reached the sink");
        // Hang guard, not a latency bound: a logger that writes on the caller's thread never
        // returns while the sink is stuck, so this fails instead of hanging the suite.
        assert!(
            returned_rx
                .recv_timeout(std::time::Duration::from_secs(20))
                .is_ok(),
            "logging blocked on a sink that stopped draining"
        );
        release_tx.send(()).expect("release the sink");
        logger.join().expect("logger thread");
        drop(guard);
    }
}
