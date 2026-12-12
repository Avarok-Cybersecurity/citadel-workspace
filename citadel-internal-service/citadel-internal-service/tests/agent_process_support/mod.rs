//! Agents that end the way an agent process does, for the tests that stop an agent and start
//! another on its store; and the store lock every restartable test agent holds, as the agent
//! binaries do (citadel_internal_service::store_lock).
//!
//! Aborting a node does not stop an agent: its kernel's spawned tasks go on writing to the store.
//! A restarted agent's opening sweep then removed an in-flight account file on Windows, and the
//! account was gone. So a test agent's store stays held until the runtime it runs on ends, and an
//! agent a test restarts runs on a runtime of its own, as an `AgentProcess`, ended with `exit`.

use citadel_internal_service::store_lock::StoreLock;
use citadel_sdk::prelude::BackendType;
use std::error::Error;
use std::future::Future;
use std::net::SocketAddr;
use std::time::Duration;
use tokio::task::JoinHandle;

/// An agent on a runtime of its own: ending it ends every task the agent started and waits for
/// the writes they had begun, as an agent process's exit does.
pub struct AgentProcess {
    runtime: Option<tokio::runtime::Runtime>,
}

impl AgentProcess {
    /// The agent `spawn` starts (its address, and its node), run as a process of its own.
    pub async fn start<F, Fut>(spawn: F) -> Result<(SocketAddr, AgentProcess), Box<dyn Error>>
    where
        F: FnOnce() -> Fut + Send + 'static,
        Fut: Future<Output = Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>>>,
    {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()?;
        let (runtime, started) = tokio::task::spawn_blocking(move || {
            let started = runtime.block_on(async move {
                let started = spawn().await;
                started
                    .map(|(bind, _node)| bind)
                    .map_err(|err| err.to_string())
            });
            (runtime, started)
        })
        .await?;
        let bind = started?;
        let runtime = Some(runtime);
        Ok((bind, AgentProcess { runtime }))
    }

    /// Ends the agent, once what it was writing is written; its store is then free.
    pub async fn exit(mut self) -> Result<(), Box<dyn Error>> {
        let runtime = self.runtime.take().ok_or("the agent has already exited")?;
        let ended = tokio::task::spawn_blocking(move || {
            runtime.shutdown_timeout(Duration::from_secs(10));
        });
        Ok(ended.await?)
    }
}

impl Drop for AgentProcess {
    fn drop(&mut self) {
        if let Some(runtime) = self.runtime.take() {
            runtime.shutdown_background();
        }
    }
}

/// Holds `backend`'s store, as the agent binaries do before the SDK opens it, until the runtime
/// this is called on ends: refused, naming the store, while another test agent holds it. The
/// store's directory is created first, as the binaries create theirs before locking it.
pub fn hold_store(backend: &BackendType) -> Result<(), Box<dyn Error>> {
    if let BackendType::Filesystem(dir) = backend {
        std::fs::create_dir_all(dir)?;
    }
    let held = StoreLock::hold(backend)?;
    drop(tokio::spawn(async move {
        let _held = held;
        std::future::pending::<()>().await
    }));
    Ok(())
}
