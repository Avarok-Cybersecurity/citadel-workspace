//! One signed-in session's messenger, assembled from what the agent already holds: the account
//! key and standing (kernel/p2p_kex), the device's mailbox key pair (kernel/mailbox_keys), the
//! pins every sender and recipient is checked under, the session's server path, and the
//! account's LocalDB for its state and outbox. Opening it publishes this device's signed mailbox
//! key, so a sender can seal to it.

use super::super::account_state::KvAccountState;
use super::super::c2s_demux::SessionServerPath;
use super::super::device_crypto::SealedDeviceCrypto;
use super::super::identities::{own_identity, OsSealRandomness, PinnedIdentities};
use super::super::mailbox_key::published_mailbox_key;
use super::super::outbox_store::KvOutboxStore;
use super::super::{PeerChannelPath, SystemClock};
use crate::kernel::conversations::kv::HostKv;
use crate::kernel::mailbox_keys::os_keygen_randomness;
use crate::kernel::p2p_kex::standing::Standing;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_multipath::messenger::{Clock, Entropy, Limits, Messenger};
use citadel_multipath::{Cid, Instant, MessageId};
use citadel_sdk::prelude::device_cert::{DeviceCertificate, DeviceId, FIRST_DEVICE};
use citadel_sdk::prelude::Ratchet;
use std::sync::Arc;

/// Wall-clock time and OS randomness: rows the outbox keeps stay meaningful across a restart.
pub(crate) struct AgentEnv;

impl Clock for AgentEnv {
    fn now(&self) -> Instant {
        SystemClock.now()
    }
}

impl Entropy for AgentEnv {
    fn message_id(&mut self) -> MessageId {
        let mut id = [0u8; 16];
        getrandom::fill(&mut id).expect("the OS has no randomness for a message id");
        MessageId(id)
    }
}

pub(crate) type SessionMessenger<R> = Messenger<
    SessionServerPath<SystemClock>,
    PeerChannelPath<R, SystemClock>,
    KvAccountState,
    SealedDeviceCrypto<PinnedIdentities, OsSealRandomness>,
    AgentEnv,
    KvOutboxStore,
>;

/// The device a session signed in as: its certificate's, the root's own, or the first device.
pub(crate) fn device_of(standing: Option<&Standing>) -> DeviceId {
    match standing {
        Some(Standing::Certified(device)) => device.certificate.device_id,
        Some(Standing::Identity(root)) => root.device_id,
        Some(Standing::SignInWindow(window)) => window.device_id,
        None => FIRST_DEVICE,
    }
}

fn certificate_of(standing: Option<&Standing>) -> Option<DeviceCertificate> {
    match standing {
        Some(Standing::Certified(device)) => Some(device.certificate.clone()),
        Some(Standing::Identity(root)) => root.own_certificate.clone(),
        Some(Standing::SignInWindow(_)) | None => None,
    }
}

/// Opens session `cid`'s messenger and publishes this device's mailbox key.
pub(crate) async fn open<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    limits: Limits,
) -> Result<SessionMessenger<R>, String> {
    let signing_key = this.account_key(cid)?;
    let keys = this.mailbox_keys()?.clone();
    let public = keys.public_key_or_create(cid, os_keygen_randomness).await?;
    let secret = keys
        .secret(cid)
        .await
        .ok_or("this device has no mailbox key")?;
    let standings = this.device_standings()?.clone();
    let now_s = crate::kernel::resume::wall_clock_ms() / 1000;
    let published = standings
        .change(cid, |current| {
            let device = device_of(current);
            let (kept, key) =
                published_mailbox_key(current, &signing_key, device, now_s, public.clone())?;
            let next = kept
                .or_else(|| current.cloned())
                .ok_or("a device with no standing published nothing")?;
            Ok::<_, String>((next, key))
        })
        .await?;
    let standing = standings.get(cid);
    let device = device_of(standing.as_ref());
    let certificate =
        certificate_of(standing.as_ref()).ok_or("this device holds no certificate")?;
    let pins = this
        .p2p_kex_pins
        .get()
        .cloned()
        .ok_or("this agent keeps no pins (CitadelWorkspaceService::p2p_kex_identity)")?;
    let crypto = SealedDeviceCrypto {
        device: citadel_multipath::DeviceId {
            cid: Cid(cid),
            device,
        },
        mailbox_secret: secret.to_vec(),
        identities: PinnedIdentities {
            me: cid,
            own: own_identity(standing.as_ref(), &signing_key)?,
            pins,
        },
        signing_key,
        certificate,
        randomness: OsSealRandomness,
    };
    let mut path = this.session_server_path(cid, SystemClock);
    path.publish(published)
        .await
        .map_err(|err| format!("publishing this device's mailbox key: {err:?}"))?;
    let kv = Arc::new(HostKv::account(this.host_io(), cid));
    Messenger::open(
        limits,
        path,
        KvAccountState::new(kv.clone()),
        crypto,
        AgentEnv,
        KvOutboxStore(kv),
    )
    .await
    .map_err(|err| format!("opening the messenger: {err:?}"))
}
