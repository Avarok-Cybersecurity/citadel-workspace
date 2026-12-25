//! Several accounts of several servers on one agent, all in use at the same time.

mod contacts;
mod server;

pub use contacts::{make_contacts, open_chat};
pub use server::start_server;

use crate::common;
use citadel_internal_service_types::{
    FileSource, InternalServiceRequest as Request, InternalServiceResponse as Response,
};
use citadel_sdk::prelude::*;
use common::pq::{username, PASSWORD};
use common::pq_accounts::password_offer;
use common::pq_window::Window;
use server::answer;
use std::collections::HashSet;
use std::error::Error;
use std::net::SocketAddr;
use uuid::Uuid;

pub type Tested<T = ()> = Result<T, Box<dyn Error>>;

/// More than fit in one read, so that the accounts' traffic really overlaps.
const EACH: usize = 15;

pub struct Account {
    pub cid: u64,
    pub name: String,
    pub server: &'static str,
    pub addr: SocketAddr,
}

pub async fn account(page: &mut Window, server: &'static str, addr: SocketAddr) -> Tested<Account> {
    let name = username("many");
    page.register(addr, &name, PASSWORD).await??;
    let cid = page.sign_in(addr, &name, &password_offer()).await??;
    Ok(Account {
        cid,
        name,
        server,
        addr,
    })
}

/// Every message that has to arrive: the account it is for, who sent it (0 is the server), text.
type Expected = HashSet<(u64, u64, Vec<u8>)>;

/// Reads until everything expected of `page` has arrived, and fails on a message that was not.
async fn arrives(
    page: &mut Window,
    who: &str,
    mut messages: Expected,
    mut stored: HashSet<(Uuid, u64)>,
    mut signs_out: Option<u64>,
    only: Option<u64>,
) -> Tested {
    while !messages.is_empty() || !stored.is_empty() || signs_out.is_some() {
        let response = page.next().await.map_err(|e| {
            format!("{who}: {e}, still missing {messages:?} {stored:?} {signs_out:?}")
        })?;
        belongs(&response, only);
        match response {
            Response::MessageNotification(n) => {
                let got = (n.cid, n.peer_cid, n.message.to_vec());
                let text = String::from_utf8_lossy(&got.2).into_owned();
                assert!(messages.remove(&got), "{who}: not for {}: {text}", got.0);
            }
            Response::FileTransferTickNotification(tick) => match tick.status {
                ObjectTransferStatus::TransferComplete => {
                    let of = tick.request_id.ok_or("a transfer without its request")?;
                    stored.remove(&(of, tick.cid));
                }
                ObjectTransferStatus::Fail(why) => return Err(why.into()),
                _ => {}
            },
            Response::DisconnectNotification(n) if n.peer_cid.is_none() => {
                assert_eq!(Some(n.cid), signs_out.take(), "{who}: {n:?}");
            }
            Response::MessageSendFailure(e) => panic!("{who}: {e:?}"),
            Response::SendFileRequestFailure(e) => panic!("{who}: {e:?}"),
            Response::ServerConnectionLost(e) => panic!("{who}: {e:?}"),
            _ => {}
        }
    }
    Ok(())
}

/// A page attached to one account hears of no other.
pub fn belongs(response: &Response, only: Option<u64>) {
    // 0: the response names no account.
    let cid = response.cid();
    if let Some(only) = only.filter(|_| cid != 0) {
        assert_eq!(cid, only, "a notification of another account: {response:?}");
    }
}

async fn say(page: &mut Window, from: u64, to: Option<u64>, text: &str) -> Tested {
    page.send(Request::Message {
        request_id: Uuid::new_v4(),
        message: text.as_bytes().to_vec(),
        cid: from,
        peer_cid: to,
        security_level: SecurityLevel::Standard,
    })
    .await
}

/// Everything at once: each account talks with its server from every page it has open, `pair`
/// writes to each other, each stores a file under the same name, and `leaves` signs out halfway.
pub async fn all_at_once(
    round: &str,
    page: &mut Window,
    second: Option<&mut Window>,
    accounts: &[&Account],
    pair: Option<(u64, u64)>,
    leaves: Option<u64>,
) -> Tested {
    let mut second = second;
    let shared = accounts[0].cid;
    let (mut expected, mut stored) = (Expected::new(), HashSet::new());
    let files = tempfile::tempdir()?;
    let path = format!("/{round}/notes.txt");
    let contents = |one: &Account| format!("{round}: the notes of {}", one.name).into_bytes();
    for turn in 0..EACH {
        if turn == EACH / 2 {
            if let Some(cid) = leaves {
                let request_id = Uuid::new_v4();
                page.send(Request::Disconnect { request_id, cid }).await?;
            }
            for one in accounts {
                let source = files.path().join(&one.name);
                std::fs::write(&source, contents(one))?;
                let request_id = Uuid::new_v4();
                stored.insert((request_id, one.cid));
                page.send(Request::SendFile {
                    request_id,
                    source: FileSource::Path(source),
                    cid: one.cid,
                    transfer_type: TransferType::RemoteEncryptedVirtualFilesystem {
                        virtual_path: path.clone().into(),
                        security_level: Default::default(),
                    },
                    peer_cid: None,
                    chunk_size: None,
                })
                .await?;
            }
        }
        for one in accounts {
            let text = format!("{round} {turn} by {}", one.name);
            say(page, one.cid, None, &text).await?;
            expected.insert((one.cid, 0, answer(one.server, one.cid, &text)));
        }
        if let Some((a, b)) = pair {
            for (from, to) in [(a, b), (b, a)] {
                let text = format!("{round} {turn} from {from} to {to}");
                say(page, from, Some(to), &text).await?;
                expected.insert((to, from, text.into_bytes()));
            }
        }
        if let Some(second) = second.as_deref_mut() {
            let text = format!("{round} {turn} by the second page");
            say(second, shared, None, &text).await?;
            expected.insert((shared, 0, answer(accounts[0].server, shared, &text)));
        }
    }
    let of_shared = |all: &Expected| all.iter().filter(|m| m.0 == shared).cloned().collect();
    let for_second = of_shared(&expected);
    arrives(page, "the first page", expected, stored, leaves, None).await?;
    if let Some(second) = second {
        arrives(
            second,
            "the second page",
            for_second,
            HashSet::new(),
            None,
            Some(shared),
        )
        .await?;
    }
    for one in accounts {
        assert_eq!(
            page.read(one.cid, &path).await??,
            contents(one),
            "{}",
            one.name
        );
    }
    Ok(())
}
