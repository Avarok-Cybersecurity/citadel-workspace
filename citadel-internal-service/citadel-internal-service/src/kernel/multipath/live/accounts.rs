//! What the rest of the agent asks of a session's messenger: open it at sign-in, which publishes
//! this device's mailbox key so the account's peers list the device before anything is sent to
//! it; the admitted devices of an account, for ILM's roster (kernel/ilm/roster_io.rs); and the
//! account's own mailbox as ILM's link to its other devices (kernel/ilm/own_mailbox.rs).

use super::serve::Command;
use crate::kernel::ilm::MailboxCopy;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_multipath::{Cid, DeviceId, Seq};
use citadel_sdk::prelude::Ratchet;
use futures::channel::{mpsc, oneshot};
use uuid::Uuid;

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    fn session_messenger(&self, cid: u64) -> Result<mpsc::UnboundedSender<Command>, String> {
        let messengers = self
            .messengers
            .clone()
            .ok_or("this agent runs no messenger")?;
        let instance = self
            .server_connection_map
            .read()
            .get(&cid)
            .map(|c| c.instance)
            .ok_or_else(|| format!("{cid} is not signed in"))?;
        Ok(self.messenger_for(&messengers, cid, instance))
    }

    /// Opens session `cid`'s messenger now, publishing this device's mailbox key.
    pub(crate) fn publish_at_sign_in(&self, cid: u64) -> Result<(), String> {
        self.session_messenger(cid).map(drop)
    }

    /// The devices of account `of` that session `cid` would seal to now, verified under `of`'s
    /// pinned identity; this device excluded.
    pub(crate) async fn admitted_devices(
        &self,
        cid: u64,
        of: u64,
    ) -> Result<Vec<[u8; 16]>, String> {
        self.ask_messenger(cid, |reply| Command::Devices { of, reply })
            .await
    }

    /// The device this agent signed account `cid` in as.
    pub(crate) fn own_device(&self, cid: u64) -> [u8; 16] {
        let standing = self.device_standings().ok().and_then(|s| s.get(cid));
        super::session::device_of(standing.as_ref())
    }

    async fn ask_mailbox(
        &self,
        request: InternalServiceRequest,
    ) -> Result<InternalServiceResponse, String> {
        match self.mailbox_answer(request).await {
            Some(InternalServiceResponse::MailboxFailure(failure)) => Err(failure.message),
            Some(answer) => Ok(answer),
            None => Err("not a mailbox request".to_string()),
        }
    }

    /// As account `cid`, deposits `body` for every verified device of account `to` but this one.
    /// With no `ttl_ms` it is sent until acknowledged, the server holding each deposit as long
    /// as it holds anything (`[mailbox] max_ttl_ms`); with one, it expires unread after that.
    pub(crate) async fn mailbox_deposit(
        &self,
        cid: u64,
        to: u64,
        body: Vec<u8>,
        ttl_ms: Option<u64>,
    ) -> Result<(), String> {
        let request_id = Uuid::new_v4();
        let request = InternalServiceRequest::MailboxSend {
            request_id,
            cid,
            to: vec![to],
            body,
            ttl_ms,
        };
        match self.ask_mailbox(request).await? {
            InternalServiceResponse::MailboxSent(_) => Ok(()),
            other => Err(format!("unexpected answer to a deposit: {other:?}")),
        }
    }

    async fn ask_messenger<A>(
        &self,
        cid: u64,
        command: impl FnOnce(oneshot::Sender<Result<A, String>>) -> Command,
    ) -> Result<A, String> {
        let commands = self.session_messenger(cid)?;
        let (reply, answer) = oneshot::channel();
        commands
            .unbounded_send(command(reply))
            .map_err(|_| "the session's messenger stopped".to_string())?;
        answer
            .await
            .map_err(|_| "the session's messenger could not open".to_string())?
    }

    /// ILM's frames the account's other devices left in this device's mailbox (split.rs).
    pub(crate) async fn mailbox_take(&self, cid: u64) -> Result<Vec<MailboxCopy>, String> {
        let taken = self
            .ask_messenger(cid, |reply| Command::IlmTake { reply })
            .await?;
        Ok(taken
            .into_iter()
            .map(|item| MailboxCopy {
                from_cid: item.from.cid.0,
                from_device: item.from.device,
                seq: item.seq.0,
                body: item.body,
            })
            .collect())
    }

    /// ILM kept its frames through each seq given: the mailbox may let them go.
    pub(crate) async fn mailbox_commit(
        &self,
        cid: u64,
        through: Vec<(u64, [u8; 16], u64)>,
    ) -> Result<(), String> {
        let through = through
            .into_iter()
            .map(|(from_cid, device, seq)| {
                let from = DeviceId {
                    cid: Cid(from_cid),
                    device,
                };
                (from, Seq(seq))
            })
            .collect();
        self.ask_messenger(cid, |reply| Command::IlmCommit { through, reply })
            .await
    }
}
