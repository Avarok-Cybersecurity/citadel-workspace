#![cfg(not(target_family = "wasm"))]
//! After a recovery the account's published identity is the recovered device's to publish, and
//! nobody else's: not an earlier session's, and not a sign-in's that was under way meanwhile.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::devices::{
        as_device, device, enrol, enrolment, grant_for, identity, revoking,
    };
    use crate::common::pq::*;
    use crate::common::recovery::*;
    use citadel_io::tokio;
    use citadel_proto::test_hooks::hold_signed_out_session;
    use citadel_sdk::prelude::*;
    use std::time::Duration;

    fn recovered_identity() -> AccountSigningKey {
        AccountSigningKey::from_seed([77; 32])
    }

    fn list_of(key: &AccountSigningKey, epoch: u64) -> RevocationList {
        RevocationList::issue(key, epoch, vec![]).unwrap()
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn the_recovered_device_publishes_and_the_earlier_one_does_not() {
        citadel_logging::setup_log();
        let (server, addr, slot, _) = server_watched(pq_settings(), Some(poisoned_argon()), None);
        let user = username("identity");
        let (server, device_b) = with_device(server);
        let all = AllChecked::default();
        let checked = all.clone();
        run(server, move |remote_a, _| async move {
            let phrase = with_phrase(&remote_a, addr, &user).await?;
            let old = login(&remote_a, &user, PASSWORD).await?;
            let cid = old.cid;
            let first = identity().public_key();
            let _ = old
                .publish_revocations(first.clone(), revoking(1, vec![device(9).0]))
                .await?;
            let server = slot.lock().await.clone().expect("the server started");
            assert!(published(&server, cid).await == Some(first.clone()));

            let remote_b = device_b.await.unwrap();
            let _ = recover(&remote_b, addr, &user, &phrase).await?;
            assert!(
                published(&server, cid).await.is_none(),
                "the recovery clears the identity"
            );
            let late = old.publish_revocations(first.clone(), revoking(2, vec![]));
            let late = tokio::time::timeout(Duration::from_secs(10), late).await;
            assert!(
                !matches!(late, Ok(Ok(_))),
                "an ended session publishes nothing"
            );
            assert!(
                published(&server, cid).await.is_none(),
                "the recovery clears the identity"
            );

            let conn = login(&remote_b, &user, PASSWORD).await?;
            let mine = recovered_identity();
            let _ = conn
                .publish_revocations(mine.public_key(), list_of(&mine, 0))
                .await?;
            let earlier = conn.publish_revocations(first, revoking(9, vec![])).await;
            assert!(earlier.is_err(), "only the new identity publishes");
            conn.disconnect().await?;
            let conn = login(&remote_b, &user, PASSWORD).await?;
            assert!(published(&server, cid).await == Some(mine.public_key()));
            conn.disconnect().await?;
            checked.done();
            remote_a.shutdown().await
        })
        .await;
        all.assert();
    }

    /// The earlier device has signed out, and its session is still closing here, when the
    /// recovered device signs in and publishes.
    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn the_recovered_device_signs_in_while_an_earlier_session_closes() {
        citadel_logging::setup_log();
        let (server, addr, slot, _) = server_watched(pq_settings(), Some(poisoned_argon()), None);
        let user = username("closing");
        let (server, device_b) = with_device(server);
        let all = AllChecked::default();
        let checked = all.clone();
        run(server, move |remote_a, _| async move {
            let phrase = with_phrase(&remote_a, addr, &user).await?;
            let old = login(&remote_a, &user, PASSWORD).await?;
            let cid = old.cid;
            let closing = hold_signed_out_session(cid);
            old.disconnect().await?;
            let remote_b = device_b.await.unwrap();
            let server = slot.lock().await.clone().expect("the server started");
            let _ = recover(&remote_b, addr, &user, &phrase).await?;
            for epoch in 0..2 {
                let conn = login(&remote_b, &user, PASSWORD).await?;
                let mine = recovered_identity();
                let list = list_of(&mine, epoch);
                let _ = conn.publish_revocations(mine.public_key(), list).await?;
                conn.disconnect().await?;
            }
            drop(closing);
            assert!(published(&server, cid).await == Some(recovered_identity().public_key()));
            checked.done();
            remote_a.shutdown().await
        })
        .await;
        all.assert();
    }

    async fn publishes(conn: &CitadelClientServerConnection<StackedRatchet>) -> bool {
        let key = AccountSigningKey::from_seed([66; 32]);
        let asked = conn.publish_revocations(key.public_key(), list_of(&key, 0));
        let answer = tokio::time::timeout(Duration::from_secs(10), asked).await;
        matches!(answer, Ok(Ok(_)))
    }

    /// Between the recovery and the recovered device's first publish, the account's first and
    /// paired devices neither publish nor sign in, and another account's publish is that
    /// account's own.
    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn only_the_recovered_device_publishes_first() {
        citadel_logging::setup_log();
        let (server, addr, slot, _) = server_watched(pq_settings(), Some(poisoned_argon()), None);
        let (user, other) = (username("window"), username("other"));
        let (server, phone) = with_device(server);
        let (server, device_b) = with_device(server);
        let all = AllChecked::default();
        let checked = all.clone();
        run(server, move |remote_a, _| async move {
            let phrase = with_phrase(&remote_a, addr, &user).await?;
            let first = login(&remote_a, &user, PASSWORD).await?;
            let cid = first.cid;
            let grant = grant_for(&first, 2).await?;
            let phone = phone.await.unwrap();
            let enrolled = enrol(&phone, addr, enrolment(&user, grant, 2)).await?;
            let paired = as_device(&phone, &user, enrolled.device.clone()).await?;
            let _ = with_phrase(&remote_a, addr, &other).await?;
            let stranger = login(&remote_a, &other, PASSWORD).await?;
            let server = slot.lock().await.clone().expect("the server started");

            let remote_b = device_b.await.unwrap();
            let _ = recover(&remote_b, addr, &user, &phrase).await?;
            assert!(!publishes(&first).await, "the first device's session");
            assert!(!publishes(&paired).await, "the paired device's session");
            assert!(login(&remote_a, &user, PASSWORD).await.is_err());
            assert!(as_device(&phone, &user, enrolled.device).await.is_err());
            assert!(publishes(&stranger).await, "an account names its own");
            assert!(published(&server, stranger.cid).await.is_some());
            assert!(published(&server, cid).await.is_none());

            let conn = login(&remote_b, &user, PASSWORD).await?;
            let mine = recovered_identity();
            let _ = conn
                .publish_revocations(mine.public_key(), list_of(&mine, 0))
                .await?;
            assert!(published(&server, cid).await == Some(mine.public_key()));
            checked.done();
            remote_a.shutdown().await
        })
        .await;
        all.assert();
    }
}
