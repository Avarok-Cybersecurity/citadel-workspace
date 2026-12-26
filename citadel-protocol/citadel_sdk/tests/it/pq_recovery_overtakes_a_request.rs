#![cfg(not(target_family = "wasm"))]
//! A recovery that overtakes a request of the account's earlier device: the request is refused,
//! and the account is left as the recovery made it.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::devices::{grant_for, identity, revoking};
    use crate::common::pq::*;
    use crate::common::recovery::*;
    use citadel_io::tokio;
    use citadel_proto::test_hooks::recovery::{hold, At};
    use citadel_sdk::prelude::*;
    use std::time::Duration;

    /// The earlier device's sign-in is past its SYN, and waits for the account's record behind the
    /// recovery.
    #[citadel_io::tokio::test(flavor = "multi_thread", worker_threads = 6)]
    async fn a_sign_in_under_way_during_a_recovery_is_not_admitted() {
        citadel_logging::setup_log();
        let (server, addr, slot, _) = server_watched(pq_settings(), Some(poisoned_argon()), None);
        let user = username("underway");
        let (server, device_b) = with_device(server);
        let all = AllChecked::default();
        let checked = all.clone();
        run(server, move |remote_a, _| async move {
            let phrase = with_phrase(&remote_a, addr, &user).await?;
            let old = login(&remote_a, &user, PASSWORD).await?;
            let cid = old.cid;
            old.disconnect().await?;
            let remote_b = device_b.await.unwrap();
            let server = slot.lock().await.clone().expect("the server started");

            // Holds the account's record until told, so both wait for it in a known order.
            let (go, wait) = std::sync::mpsc::channel::<()>();
            let manager = server.account_manager().clone();
            let held = tokio::spawn(async move {
                let hold = move |_: &_| {
                    let _ = tokio::task::block_in_place(|| wait.recv());
                    Ok(())
                };
                manager.update_devices(cid, hold).await
            });
            tokio::time::sleep(Duration::from_millis(500)).await;
            let recovering = {
                let (remote_b, user, phrase) = (remote_b.clone(), user.clone(), phrase.clone());
                tokio::spawn(async move { recover(&remote_b, addr, &user, &phrase).await })
            };
            tokio::time::sleep(Duration::from_secs(2)).await;
            let signing_in = {
                let (remote_a, user) = (remote_a.clone(), user.clone());
                tokio::spawn(async move { login(&remote_a, &user, PASSWORD).await.map(|_| ()) })
            };
            tokio::time::sleep(Duration::from_secs(2)).await;
            assert!(!recovering.is_finished() && !signing_in.is_finished());
            go.send(()).unwrap();
            held.await.unwrap()?;
            let _ = recovering.await.unwrap()?;
            let admitted = tokio::time::timeout(Duration::from_secs(30), signing_in).await;
            assert!(
                !matches!(admitted, Ok(Ok(Ok(())))),
                "the earlier device's sign-in is refused"
            );
            checked.done();
            remote_a.shutdown().await
        })
        .await;
        all.assert();
    }

    /// What the earlier device asks for.
    #[derive(Copy, Clone, Debug, PartialEq, Eq)]
    enum Asks {
        SignIn,
        Publish,
        Enrolment,
        Password,
    }

    /// Holds the earlier device's request, recovers the account meanwhile, lets it go on. Returns
    /// whether the request succeeded, and whether the account is not as the recovery left it.
    async fn overtaken(asks: Asks) -> (bool, bool) {
        let at = match asks {
            Asks::SignIn => At::SynOpened,
            Asks::Publish | Asks::Enrolment => At::DeviceChange,
            Asks::Password => At::FactorChange,
        };
        citadel_logging::setup_log();
        let (server, addr, slot, _) = server_watched(pq_settings(), Some(poisoned_argon()), None);
        let user = username("overtaken");
        let (server, device_b) = with_device(server);
        let (tell, told) = std::sync::mpsc::channel();
        run(server, move |remote_a, _| async move {
            let phrase = with_phrase(&remote_a, addr, &user).await?;
            let old = login(&remote_a, &user, PASSWORD).await?;
            let cid = old.cid;
            let remote_b = device_b.await.unwrap();
            let server = slot.lock().await.clone().expect("the server started");
            if asks == Asks::SignIn {
                old.disconnect().await?;
            }
            let mut held = hold(at, cid);
            let asking = {
                let (remote_a, user) = (remote_a.clone(), user.clone());
                tokio::spawn(async move {
                    match asks {
                        Asks::Enrolment => grant_for(&old, 2).await.is_ok(),
                        Asks::Password => old.set_password(NEW_PASSWORD, password()).await.is_ok(),
                        Asks::SignIn => login(&remote_a, &user, PASSWORD).await.is_ok(),
                        Asks::Publish => {
                            let key = identity().public_key();
                            old.publish_revocations(key, revoking(1, vec![]))
                                .await
                                .is_ok()
                        }
                    }
                })
            };
            let arrived = tokio::time::timeout(Duration::from_secs(15), held.arrived()).await;
            assert!(arrived.is_ok(), "the request never reached {at:?}");
            let _ = recover(&remote_b, addr, &user, &phrase).await?;
            drop(held);
            let done = tokio::time::timeout(Duration::from_secs(20), asking).await;
            // Given time to reach the record even if its caller was told of the end first.
            tokio::time::sleep(Duration::from_secs(1)).await;
            let changed = published(&server, cid).await.is_some() || several(&server, cid).await;
            let changed = changed
                || asks == Asks::Password && login(&remote_b, &user, NEW_PASSWORD).await.is_ok();
            let _ = tell.send((matches!(done, Ok(Ok(true))), changed));
            remote_a.shutdown().await
        })
        .await;
        told.try_recv().expect("it stopped before its checks")
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_publish_a_recovery_overtook_fixes_no_identity() {
        assert_eq!(overtaken(Asks::Publish).await, (false, false));
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn an_enrolment_a_recovery_overtook_adds_no_device() {
        assert_eq!(overtaken(Asks::Enrolment).await, (false, false));
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_password_change_a_recovery_overtook_is_not_made() {
        assert_eq!(overtaken(Asks::Password).await, (false, false));
    }

    /// Its SYN was opened by the replaced bundle, and its account is not on the session yet.
    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_sign_in_a_recovery_overtook_at_its_syn_is_not_admitted() {
        assert_eq!(overtaken(Asks::SignIn).await, (false, false));
    }
}
