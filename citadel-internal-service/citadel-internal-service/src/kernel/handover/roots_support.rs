//! Two agents of one device over real account stores, for the tests of what becomes of recovery
//! roots: the ports the kernel and the standby use, with a vault store that can be made to fail.

use super::accounts_port::{AccountsPort, Unsent};
use super::known_accounts::KnownAccounts;
use super::manifest_store::MemoryManifest;
use super::reach::Reach;
use super::roots_port::{HeldVault, RootsPort};
use super::set_by::SetBy;
use super::side::HandoverSide;
use super::side_import::TakenIn;
use super::take_rules::Refused;
use super::Refusal;
use crate::kernel::revfs_seed::rooted::{keys_of, openable, put_together};
use crate::kernel::revfs_seed::{MemoryRevfsVault, RevfsVaultStore, Roots, Vault};
use async_trait::async_trait;
use citadel_internal_service_types::{AccountRecords, LeaseHolder, LeaseIntent};
use citadel_sdk::prelude::{AccountManager, BackendType, PersistenceHandler, StackedRatchet};
use citadel_user::auth::{DeclaredAuthenticationMode, PqAuthSide};
use citadel_user::client_account::ClientNetworkAccount;
use citadel_user::prelude::ConnectionInfo;
use parking_lot::Mutex;
use std::sync::Arc;
use zeroize::Zeroizing;

pub(super) type R = StackedRatchet;
pub(super) const TTL: u64 = 15_000;
pub(super) const HOST: &str = "acme.example";

/// What goes wrong with the store the vault and the file keys are in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Fault {
    /// The write or removal after this many refuses, and so does each one after it.
    StopsAfter(usize),
    /// File keys are written, and something else is there afterwards.
    FileKeysReadBackWrong,
}

#[derive(Default)]
pub(super) struct Disk {
    records: MemoryRevfsVault,
    pub(super) fault: Mutex<Option<Fault>>,
}

impl Disk {
    fn write(&self) -> Result<(), String> {
        match self.fault.lock().as_mut() {
            Some(Fault::StopsAfter(0)) => Err("the disk is gone".to_string()),
            Some(Fault::StopsAfter(left)) => {
                *left -= 1;
                Ok(())
            }
            _ => Ok(()),
        }
    }
}

pub(super) struct OnDisk(pub(super) Arc<Disk>);

#[async_trait]
impl RevfsVaultStore for OnDisk {
    async fn load(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        self.0.records.load().await
    }
    async fn save(&self, key: Zeroizing<Vec<u8>>) -> Result<(), String> {
        self.0.write()?;
        self.0.records.save(key).await
    }
    async fn remove(&self) -> Result<(), String> {
        self.0.write()?;
        self.0.records.remove().await
    }
    async fn load_file_keys(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        self.0.records.load_file_keys().await
    }
    async fn save_file_keys(&self, mut keys: Zeroizing<Vec<u8>>) -> Result<(), String> {
        self.0.write()?;
        if *self.0.fault.lock() == Some(Fault::FileKeysReadBackWrong) {
            let last = keys.len() - 2;
            keys[last] ^= 1;
        }
        self.0.records.save_file_keys(keys).await
    }
}

pub(super) struct Agent {
    pub(super) side: HandoverSide,
    pub(super) vault: HeldVault,
    pub(super) disk: Arc<Disk>,
    pub(super) accounts: PersistenceHandler<R, R>,
    pub(super) set_by: Arc<SetBy>,
    pub(super) known: Arc<KnownAccounts>,
}

pub(super) async fn agent(me: LeaseHolder) -> Agent {
    agent_over(me, BackendType::InMemory).await
}

/// An agent whose accounts are the ones in `store`.
pub(super) async fn agent_over(me: LeaseHolder, store: BackendType) -> Agent {
    let manager = AccountManager::<R, R>::new(store, None, None, None)
        .await
        .unwrap();
    let accounts = manager.get_persistence_handler().clone();
    let disk = Arc::new(Disk::default());
    let vault: HeldVault = Arc::new(std::sync::OnceLock::new());
    let _first = vault.set(Vault::new(Arc::new(OnDisk(disk.clone()))));
    let roots = Arc::new(RootsPort::new(
        me,
        vault.clone(),
        Arc::new(accounts.clone()),
    ));
    let unsent = match me {
        LeaseHolder::InstalledAgent => Unsent::Kept,
        LeaseHolder::InPageAgent => Unsent::Replaced,
    };
    let set_by = Arc::new(SetBy::default());
    set_by.open(&BackendType::InMemory).unwrap();
    let known = Arc::new(KnownAccounts::default());
    known.open(&BackendType::InMemory).unwrap();
    let side = HandoverSide {
        me,
        ports: vec![
            Arc::new(AccountsPort {
                backend: accounts.clone(),
                me,
                files: None,
                unsent,
                conversations: None,
                roots: roots.clone(),
                unreadable: Default::default(),
                said: Default::default(),
                set_by: (me == LeaseHolder::InstalledAgent).then(|| set_by.clone()),
                known: (me == LeaseHolder::InstalledAgent).then(|| known.clone()),
            }),
            roots,
        ],
        manifest: Arc::new(MemoryManifest::default()),
    };
    Agent {
        side,
        vault,
        disk,
        accounts,
        set_by,
        known,
    }
}

pub(super) fn roots(bytes: &[u8]) -> Roots {
    let mut roots = Roots::new(&[bytes[0]; 32]);
    for byte in &bytes[1..] {
        roots.add(&Roots::new(&[*byte; 32]));
    }
    roots
}

impl Agent {
    pub(super) fn vault(&self) -> &Vault {
        self.vault.get().unwrap()
    }

    /// An account registered here, with the recovery roots `held`, the current one first.
    pub(super) async fn has(&self, cid: u64, held: &[u8]) {
        let account = ClientNetworkAccount::<R, R>::new_from_network_personal(
            cid,
            None,
            DeclaredAuthenticationMode::PostQuantum {
                username: format!("user{cid}"),
                full_name: format!("user{cid}"),
                side: PqAuthSide::Client,
            },
            ConnectionInfo {
                addr: "127.0.0.1:1".parse().unwrap(),
            },
        )
        .await
        .unwrap();
        self.accounts.save_cnac(&account).await.unwrap();
        crate::kernel::server_host::store_in(&self.accounts, cid, HOST)
            .await
            .unwrap();
        self.set_roots(cid, held).await;
    }

    pub(super) async fn set_roots(&self, cid: u64, held: &[u8]) {
        put_together(self.vault(), &self.accounts, cid, roots(held), None)
            .await
            .unwrap();
    }

    /// The first byte of each root this agent opens, the current one first.
    pub(super) async fn opens(&self, cid: u64) -> Vec<u8> {
        let held = openable(self.vault(), &self.accounts, cid).await.unwrap();
        held.iter()
            .flat_map(|roots| roots.all().map(|root| root[0]).collect::<Vec<_>>())
            .collect()
    }

    /// Whether this agent can open what is sealed under the file key of root `byte`: from a root
    /// it opens, or from a key that was handed over.
    pub(super) async fn opens_files_of(&self, cid: u64, byte: u8) -> bool {
        let host = crate::kernel::server_host::load_from(&self.accounts, cid);
        // An account that is not here has no host of its own: `HOST` is where most of them are.
        let host = host.await.unwrap().unwrap_or(HOST.to_string());
        let wanted = &keys_of(&roots(&[byte]), &host, cid).unwrap()[0];
        let handed = self.vault().file_keys().await.unwrap();
        self.opens(cid).await.contains(&byte) || handed.of(cid).iter().any(|key| key.is(wanted))
    }

    pub(super) async fn has_a_vault(&self) -> bool {
        self.vault().stored().await.unwrap().is_some()
    }

    pub(super) async fn lend(&self, now: u64) -> Result<(AccountRecords, Vec<u64>), Refusal> {
        let given = self.side.give(Some(TTL), now, &Reach::Every).await?;
        Ok((given.records, given.left_out))
    }

    /// The installed agent takes the lease, so that a browser has a writer to follow.
    pub(super) async fn takes_the_lease(&self, now: u64) {
        let nothing = AccountRecords {
            lease: None,
            records: Vec::new(),
            removed: None,
            settled: None,
            another: None,
        };
        let _taken = self.takes(nothing, now).await;
    }

    pub(super) async fn takes(&self, records: AccountRecords, now: u64) -> TakenIn {
        let intent = LeaseIntent::TakeLease { ttl_ms: TTL };
        let taken = self.side.take_in(records, intent, now, &Reach::Every);
        taken.await.unwrap()
    }

    pub(super) async fn follows(&self, lent: AccountRecords, now: u64) -> Result<TakenIn, Refused> {
        let intent = LeaseIntent::FollowLease;
        self.side.take_in(lent, intent, now, &Reach::Every).await
    }
}
