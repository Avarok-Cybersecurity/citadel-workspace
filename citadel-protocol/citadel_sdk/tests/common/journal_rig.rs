//! For the C2S journal tests: an echo server behind a [`KillableProxy`], and a managed client
//! whose heal steps the test sees. The proxy reads each direction of the link frame by frame from
//! the start ([`NO_FRAME`]), so a test can make the link die at a chosen frame later.

#[path = "migrate_rig.rs"]
pub mod migrate_rig;
#[path = "wt_migrate_rig.rs"]
pub mod wt_migrate_rig;

use super::half_open::{login_after_local_teardown, standard};
use super::heal_steps::Observed;
use super::link_kill::KillableProxy;
use citadel_io::tokio;
use citadel_io::tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};
use citadel_sdk::prefabs::client::single_connection::SingleClientServerConnectionKernel;
use citadel_sdk::prefabs::client::ServerConnectionSettingsBuilder;
use citadel_sdk::prelude::*;
use citadel_sdk::test_common::{managed, server_info_reactive, ManualClock};
use futures::StreamExt;
use std::future::Future;
use std::time::Duration;
use uuid::Uuid;

/// A header no frame has (the disabled obfuscator's key packet is all `0xFF`).
pub const NO_FRAME: (u8, u8) = (0xEE, 0xEE);
/// The header of a message or a rekey frame: `GROUP_PACKET`, `GROUP_HEADER`.
pub const GROUP_HEADER: (u8, u8) = (2, 0);
/// Bounds each wait on a loaded runner. Without the journal the awaited frame never arrives, at
/// any speed: the bound only turns that into a failure instead of a hang.
pub const PATIENCE: Duration = Duration::from_secs(60);

/// What the client's handler is given besides its connection.
pub struct Rig {
    pub proxy: KillableProxy,
    pub steps: UnboundedReceiver<LinkHealEvent>,
    /// The client's link clock: a heal attempt after a failed one waits for it.
    pub clock: std::sync::Arc<ManualClock>,
    /// The server's link clock: its seal deadlines pass only when the test advances it.
    pub server_clock: std::sync::Arc<ManualClock>,
    /// The server itself, for a second path to it (a migrate's).
    pub server_addr: std::net::SocketAddr,
    pub username: String,
}

/// Runs `body` as a managed client under `policy`, against an echo server, through the proxy.
pub async fn run<F, Fut>(policy: LinkPolicy, body: F)
where
    F: FnOnce(CitadelClientServerConnection<StackedRatchet>, Rig) -> Fut + Send + 'static,
    Fut: Future<Output = Result<(), NetworkError>> + Send + 'static,
{
    run_dying_at(policy, NO_FRAME, body).await
}

/// [`run`], with the client's first link dying at its first frame headed `dies_at`, which may be
/// one the sign-in itself writes.
pub async fn run_dying_at<F, Fut>(policy: LinkPolicy, dies_at: (u8, u8), body: F)
where
    F: FnOnce(CitadelClientServerConnection<StackedRatchet>, Rig) -> Fut + Send + 'static,
    Fut: Future<Output = Result<(), NetworkError>> + Send + 'static,
{
    citadel_logging::setup_log();
    let server_clock = ManualClock::new();
    let server_links = server_clock.clone();
    let (server, server_addr) = server_info_reactive::<_, _, StackedRatchet>(
        |mut connection| async move {
            let (mut tx, mut rx) = connection.take_channel().unwrap().split();
            while let Some(msg) = rx.next().await {
                tx.send(msg).await?;
            }
            Ok(())
        },
        |builder| {
            let _ = builder.with_link_manager(managed(server_links));
        },
    );
    let proxy = KillableProxy::start(server_addr).await;
    proxy.withhold.arm(dies_at.0, dies_at.1);
    proxy.withhold_down.arm(NO_FRAME.0, NO_FRAME.1);
    let username = format!("jr_{}", &Uuid::new_v4().to_string()[..8]);
    let clock = ManualClock::new();
    let (steps_tx, steps) = unbounded_channel();
    let rig = Rig {
        proxy: proxy.clone(),
        steps,
        clock: clock.clone(),
        server_clock,
        server_addr,
        username: username.clone(),
    };
    let inner = SingleClientServerConnectionKernel::new(
        ServerConnectionSettingsBuilder::<StackedRatchet, _>::credentialed_registration(
            proxy.addr,
            username.as_str(),
            username.as_str(),
            "password123",
            CertVerification::SelfSignedAccepted,
        )
        .with_udp_mode(UdpMode::Disabled)
        .build()
        .unwrap(),
        move |conn| body(conn, rig),
    );
    let client = citadel_sdk::test_common::node_builder()
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .with_link_manager(LinkManagerMode::Managed(
            ManagedLinks::new(clock, policy).unwrap(),
        ))
        .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
        .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
        .build(Observed {
            inner,
            steps: steps_tx,
        })
        .unwrap();
    let task = async move {
        tokio::select! {
            res = server => panic!("the server ended first: {:?}", res.map(|_| ())),
            res = client => res.map(|_| ()),
        }
    };
    let result = citadel_io::time::runnable_timeout(PATIENCE * 5, task)
        .await
        .expect("the test timed out");
    assert!(result.is_ok(), "{result:?}");
}

/// The next heal step, within [`PATIENCE`].
pub async fn next_step(steps: &mut UnboundedReceiver<LinkHealEvent>) -> HealStep {
    tokio::time::timeout(PATIENCE, steps.recv())
        .await
        .expect("no heal step")
        .expect("the kernel is gone")
        .step
}

/// The heal's steps until it ends, each retry let run at once; the last step is returned.
pub async fn heal_ends(rig: &mut Rig) -> HealStep {
    loop {
        match next_step(&mut rig.steps).await {
            HealStep::Failed {
                next_retry_in: Some(wait),
                ..
            } => rig.clock.advance(wait),
            HealStep::Failed { .. } => continue,
            end => return end,
        }
    }
}

/// A heal the server refuses for `reason`, and so ends the session: that refusal is unsealed, so
/// it costs the client one path (`HealFailure::RefusedUnsealed`), and the next path is refused
/// `NotHeld`, which ends the heal.
pub async fn refused_then_ended(rig: &mut Rig, reason: ReattachRefusal) {
    loop {
        match next_step(&mut rig.steps).await {
            HealStep::Failed {
                reason: HealFailure::RefusedUnsealed,
                detail,
                next_retry_in: Some(wait),
            } => {
                assert!(
                    detail.contains(&format!("{reason:?}")),
                    "refused for {detail}, not {reason:?}"
                );
                rig.clock.advance(wait);
                break;
            }
            HealStep::Failed {
                next_retry_in: Some(wait),
                ..
            } => rig.clock.advance(wait),
            other => panic!("the heal took {other:?} before the server refused it {reason:?}"),
        }
    }
    assert_eq!(
        heal_ends(rig).await,
        HealStep::Refused {
            reason: ReattachRefusal::NotHeld
        }
    );
}

/// Signs in again once the refused session is gone on both ends, and echoes over it.
pub async fn signs_in_afresh(
    conn: &CitadelClientServerConnection<StackedRatchet>,
    rig: &Rig,
) -> Result<(), NetworkError> {
    let fresh =
        login_after_local_teardown(conn.remote(), &rig.username, "password123", standard(false))
            .await?;
    assert_eq!(
        fresh.cid, conn.cid,
        "a fresh sign-in keeps the account's CID"
    );
    let mut fresh = fresh;
    let (mut tx, mut rx) = fresh.take_channel().unwrap().split();
    tx.send(SecBuffer::from(&b"signed in afresh"[..])).await?;
    let echo = tokio::time::timeout(PATIENCE, rx.next()).await;
    let echo = echo.expect("no echo after the fresh sign-in");
    assert_eq!(
        echo.expect("the channel ended").as_ref(),
        b"signed in afresh"
    );
    Ok(())
}
