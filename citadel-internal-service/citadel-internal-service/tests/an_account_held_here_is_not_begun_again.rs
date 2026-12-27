//! On an agent that does not know whose program connects, an account begins only under a name this
//! device holds no account of, whichever server answers and however the name and the address are
//! written; and a name it holds none of may be tried as often as it takes.

use crate::handover::Done;
use crate::held_account::{agent, held, lent_to, OTHER_PASSWORD};
use crate::pairing::{grant, join};
use crate::restart::{listener, stop, Host};
use crate::support::temp_store;
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::browser_caller::PageTcp;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use common::pq::{username, PASSWORD};
use common::pq_accounts::password_offer;
use common::pq_window::Window;
use std::collections::{BTreeMap, BTreeSet};
use std::error::Error;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use uuid::Uuid;

const HELD: &str = "This computer already has an account named";

/// Every file under `dir`.
fn files(dir: &Path) -> std::io::Result<BTreeMap<PathBuf, Vec<u8>>> {
    let mut found = BTreeMap::new();
    for entry in std::fs::read_dir(dir)? {
        let path = entry?.path();
        match path.is_dir() {
            true => found.extend(files(&path)?),
            false => {
                let _first = found.insert(path.clone(), std::fs::read(&path)?);
            }
        }
    }
    Ok(found)
}

fn same_files(before: &BTreeMap<PathBuf, Vec<u8>>, dir: &Path) -> Done {
    let after = files(dir)?;
    let changed: Vec<_> = before
        .keys()
        .chain(after.keys())
        .filter(|path| before.get(*path) != after.get(*path))
        .collect();
    assert!(changed.is_empty(), "{changed:?}");
    assert!(!before.is_empty());
    Ok(())
}

fn register_at(server_addr: String, username: String) -> InternalServiceRequest {
    InternalServiceRequest::Register {
        resume_lifetime_s: None,
        request_id: Uuid::new_v4(),
        server_addr,
        full_name: "Somebody".into(),
        username,
        proposed_password: OTHER_PASSWORD.into(),
        connect_after_register: false,
        session_security_settings: citadel_sdk::prelude::default_session_security_settings(),
        server_password: None,
        admission_token: None,
    }
}

async fn refusal(
    page: &mut Window,
    request: InternalServiceRequest,
) -> Result<String, Box<dyn Error>> {
    let id = *request.request_id().ok_or("a request with no id")?;
    page.send(request).await?;
    match page.next_of(id).await? {
        InternalServiceResponse::RegisterFailure(refused) => Ok(refused.message),
        other => Err(format!("not refused: {other:?}").into()),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn registering_its_name_is_refused_and_leaves_every_file_as_it_was() -> Done {
    let held = held().await?;
    let mut page = Window::open(held.agent).await?;
    let before = files(&held.store)?;
    // The other server has no account of that name spelled so: it would accept each of these.
    let free = format!(" {} ", held.name);
    for name in [held.name.clone(), free, format!("\t{}\n", held.name)] {
        let refused = refusal(&mut page, register_at(held.at.to_string(), name)).await?;
        assert!(refused.contains(HELD), "{refused}");
        assert!(refused.contains("Sign in to it"), "{refused}");
    }
    same_files(&before, &held.store)?;
    assert_eq!(lent_to(&mut page).await?, BTreeSet::new());
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn joining_it_by_pairing_is_refused_and_leaves_every_file_as_it_was() -> Done {
    let mut held = held().await?;
    let mut offer = password_offer();
    offer.password = Some(OTHER_PASSWORD.into());
    let theirs = held.others.sign_in(held.at, &held.name, &offer).await??;
    let before = files(&held.store)?;
    let (_others, granted) = grant(held.others, theirs, held.agent).await?;
    let refused = join(granted).await?.err().ok_or("it was joined")?;
    assert!(refused.contains(HELD), "{refused}");
    same_files(&before, &held.store)?;
    let mut page = Window::open(held.agent).await?;
    assert_eq!(lent_to(&mut page).await?, BTreeSet::new());
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn no_spelling_of_the_name_or_the_address_reaches_a_server() -> Done {
    common::setup_log();
    let (own, at) = Host::new().start(listener()?);
    let store = temp_store();
    let mut page = Window::open(agent::<PageTcp<false>>(&store).await?).await?;
    let name = username("spelled");
    let cid = page.register(at, &name, PASSWORD).await??.cid;
    stop(own).await;
    let before = files(&store)?;

    let answering = TcpListener::bind(at)?;
    answering.set_nonblocking(true)?;
    let port = at.port();
    let addresses = [
        format!("127.0.0.1:{port}"),
        format!(" 127.0.0.1:{port} "),
        format!("localhost:{port}"),
        format!("LOCALHOST:{port}"),
        format!("localhost.:{port}"),
        format!("[::1]:{port}"),
        format!("ws://127.0.0.1:{port}"),
        format!("ws://localhost:{port}/"),
        format!("wss://localhost:{port}/"),
        "wss://127.0.0.1/".to_string(),
        "127.0.0.1".to_string(),
    ];
    for address in addresses {
        for name in [name.clone(), format!(" {name}"), format!("{name}\t")] {
            let _refused = refusal(&mut page, register_at(address.clone(), name)).await?;
            let reached = answering.accept().map(|(_, from)| from);
            assert!(reached.is_err(), "{address}: {reached:?}");
        }
    }
    same_files(&before, &store)?;
    assert_eq!(
        lent_to(&mut page).await?,
        BTreeSet::from([cid]),
        "its own page"
    );
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn a_name_in_other_letters_is_another_account() -> Done {
    let held = held().await?;
    let mut page = Window::open(held.agent).await?;
    let other = held.name.to_uppercase();
    let cid = page.register(held.at, &other, OTHER_PASSWORD).await??.cid;
    assert_ne!(cid, held.cid);
    assert_eq!(lent_to(&mut page).await?, BTreeSet::from([cid]));
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn a_registration_that_broke_off_is_made_again() -> Done {
    common::setup_log();
    let mut page = Window::open(agent::<PageTcp<false>>(&temp_store()).await?).await?;
    let name = username("retry");
    // Something that takes the connection and hangs up, then nothing at all, then the server.
    let cut = listener()?;
    let at = cut.local_addr()?;
    let hung_up = tokio::task::spawn_blocking(move || cut.accept().map(|_| ()));
    assert!(page.register(at, &name, PASSWORD).await?.is_err());
    hung_up.await??;
    assert!(page.register(at, &name, PASSWORD).await?.is_err());
    let (_server, at) = Host::new().start(TcpListener::bind(at)?);
    let cid = page.register(at, &name, PASSWORD).await??.cid;
    assert_eq!(page.sign_in(at, &name, &password_offer()).await??, cid);
    Ok(())
}
