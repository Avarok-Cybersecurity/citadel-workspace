//! Starting a node's exit: whatever the node, the same egress port, checks and records.

use super::{ExitHost, Inner, Running};
use crate::vpn::exit_config::{ExitRole, RecordsDefault};
use crate::vpn::open_tunnels::OpenTunnels;
use crate::vpn::{
    ConnectionRecording, Ended, ExitEgress, ExitRun, MachineNetworks, RecordFiles, Recording,
};
use citadel_vpn::{Audience, CloseReason};
use futures::channel::{mpsc, oneshot};
use futures::future::{select, Either};
use futures::{Future, StreamExt};
use std::io;
use std::sync::Arc;
use std::time::Duration;

/// How often an exit looks for a finished day to write its clients' lines.
const RECORDS_CHECK: Duration = Duration::from_secs(60);
/// How often an exit writes the connections that are over.
const CONNECTIONS_WRITE: Duration = Duration::from_secs(5);

/// Takes its start off the host as it ends, however it ends.
struct Ends<A> {
    host: Arc<Inner<A>>,
    start: u64,
}

impl<A> Drop for Ends<A> {
    fn drop(&mut self) {
        let mut runs = self.host.runs.lock();
        if runs.start == self.start {
            runs.now = None;
        }
    }
}

impl<A: Clone + Send + 'static> ExitHost<A> {
    /// Offers `role` to `audience` from now on, its traffic leaving by `egress`, on the machine
    /// whose networks are `own`, its connection records in `files`. What it returns is the exit:
    /// it runs while that is polled, and ends with it, or with [`stop`](Self::stop). `Err` before
    /// anything is offered or changed on the machine.
    pub fn start(
        &self,
        role: &ExitRole,
        audience: Audience,
        egress: &dyn ExitEgress,
        own: Box<dyn MachineNetworks>,
        files: Box<dyn RecordFiles>,
    ) -> Result<impl Future<Output = io::Result<Ended>> + Send + 'static, String> {
        let ready = egress.ready(role)?;
        let connections = ConnectionRecording {
            files,
            most_bytes: role.records.most_bytes,
            per_member: role.per_member(),
            every: CONNECTIONS_WRITE,
        };
        let (joins, clients) = mpsc::unbounded();
        let (stop, stopped) = oneshot::channel();
        let open = OpenTunnels::default();
        let (records_changed, records_by_default) = mpsc::unbounded();
        let follows = role.records.default == RecordsDefault::Workspace;
        let mut offer = role.offer(audience);
        let ends = {
            let mut runs = self.0.runs.lock();
            if runs.now.is_some() {
                return Err("the exit runs already".into());
            }
            offer.records.on |= follows && runs.workspace_records;
            runs.start += 1;
            runs.now = Some(Running {
                offer: offer.clone(),
                follows_workspace: follows.then_some(records_changed),
                joins,
                open: open.clone(),
                _stop: stop,
            });
            Ends {
                host: self.0.clone(),
                start: runs.start,
            }
        };
        self.0.clients.rejoin(|c| self.join(c));
        let exit = ready(ExitRun {
            offer,
            records_by_default: records_by_default.boxed(),
            clients: clients.boxed(),
            open,
            recording: Recording::to_log(RECORDS_CHECK, connections),
            own,
        });
        Ok(async move {
            let _ends = ends;
            match select(exit, stopped).await {
                Either::Left((ended, _)) => ended,
                Either::Right(_) => Ok(Ended::Closed(CloseReason::NoLongerOffered)),
            }
        })
    }
}
