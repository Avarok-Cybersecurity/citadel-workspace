#![cfg(not(target_family = "wasm"))]
//! The name a contact request, and its answer, arrive with is the one the server records for the
//! account that sent it, whatever that account's node wrote in the signal.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::contact_names::*;
    use crate::common::pq::*;
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use std::time::Duration;

    /// Long enough for a request to reach the server and be kept; nobody is there to answer it.
    const UNANSWERED: Duration = Duration::from_secs(3);

    #[tokio::test(flavor = "multi_thread")]
    async fn a_request_and_its_acceptance_arrive_under_the_recorded_names() {
        with_two_accounts(|mut pair: Pair| async move {
            let remote = &pair.remote;
            let asker = login(remote, &pair.asker, PASSWORD).await?;
            let asked = login(remote, &pair.asked, PASSWORD).await?;

            // The asker's node writes another name beside its request.
            let request = registration((asker.cid, asked.cid), WRITTEN, None);
            remote.send(request).await?;
            let requested = next_registration(&mut pair.events, asked.cid).await;
            assert_eq!(requested.name, pair.asker, "the request's name");

            // The asked node accepts under another name too.
            let ticket = requested.ticket.expect("a relayed request has its ticket");
            let accept = PeerResponse::Accept(Some(WRITTEN.to_string()));
            let answer = registration((asked.cid, asker.cid), WRITTEN, Some((ticket, accept)));
            remote.send_with_custom_ticket(ticket, answer).await?;
            let answered = next_registration(&mut pair.events, asker.cid).await;
            assert_eq!(answered.name, pair.asked, "the answer's name");
            assert_eq!(answered.accepted_as.as_deref(), Some(pair.asked.as_str()));

            let kept = kept_name(remote, asker.cid, asked.cid).await?;
            assert_eq!(kept.as_deref(), Some(pair.asked.as_str()));

            asker.disconnect().await?;
            asked.disconnect().await
        })
        .await
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_refusal_arrives_under_the_name_of_the_account_that_refused() {
        with_two_accounts(|mut pair: Pair| async move {
            let remote = &pair.remote;
            let asker = login(remote, &pair.asker, PASSWORD).await?;
            let asked = login(remote, &pair.asked, PASSWORD).await?;

            // Both nodes write what the SDK writes: the asker its own name, the one asked the
            // request's name back.
            let request = registration((asker.cid, asked.cid), &pair.asker, None);
            remote.send(request).await?;
            let requested = next_registration(&mut pair.events, asked.cid).await;
            assert_eq!(requested.name, pair.asker);
            citadel_sdk::responses::peer_register(requested.signal, false, remote).await?;

            let refused = next_registration(&mut pair.events, asker.cid).await;
            assert_eq!(refused.name, pair.asked, "the refusal's name");
            assert_eq!(kept_name(remote, asker.cid, asked.cid).await?, None);

            asker.disconnect().await?;
            asked.disconnect().await
        })
        .await
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn two_accounts_asking_each_other_at_once_get_each_others_recorded_names() {
        with_two_accounts(|mut pair: Pair| async move {
            let remote = &pair.remote;
            let asker = login(remote, &pair.asker, PASSWORD).await?;
            let asked = login(remote, &pair.asked, PASSWORD).await?;

            let request = registration((asker.cid, asked.cid), WRITTEN, None);
            remote.send(request).await?;
            let _ = next_registration(&mut pair.events, asked.cid).await;
            // Not answered: the one asked asks too, which the server takes as the answer.
            let back = registration((asked.cid, asker.cid), WRITTEN, None);
            remote.send(back).await?;

            // Each is told it is accepted, under the other's recorded name.
            for _ in 0..2 {
                let (told, accepted) = next_delivery(&mut pair.events).await;
                let other = if told == asker.cid {
                    &pair.asked
                } else {
                    &pair.asker
                };
                assert_eq!(&accepted.name, other, "what {told} is told");
                assert_eq!(accepted.accepted_as.as_ref(), Some(other));
            }
            for (one, other, name) in [
                (asker.cid, asked.cid, &pair.asked),
                (asked.cid, asker.cid, &pair.asker),
            ] {
                let kept = kept_name(remote, one, other).await?;
                assert_eq!(kept.as_deref(), Some(name.as_str()), "{one} keeps {other}");
            }

            asker.disconnect().await?;
            asked.disconnect().await
        })
        .await
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn asking_back_answers_a_waiting_request_under_the_recorded_name() {
        with_two_accounts(|mut pair: Pair| async move {
            let remote = &pair.remote;
            let asked_cid = remote
                .account_manager()
                .get_persistence_handler()
                .get_cid_by_username(&pair.asked);

            // The one asked is away; the request waits, and outlives its asker's session.
            let asker = login(remote, &pair.asker, PASSWORD).await?;
            let request = registration((asker.cid, asked_cid), &pair.asker, None);
            remote.send(request).await?;
            tokio::time::sleep(UNANSWERED).await;
            asker.disconnect().await?;
            let asker = login(remote, &pair.asker, PASSWORD).await?;

            // The one asked comes back and asks in turn, writing another name.
            let asked = login(remote, &pair.asked, PASSWORD).await?;
            let back = registration((asked.cid, asker.cid), WRITTEN, None);
            remote.send(back).await?;
            let accepted = next_registration(&mut pair.events, asker.cid).await;
            assert_eq!(accepted.name, pair.asked, "what the asker is told");
            assert_eq!(accepted.accepted_as.as_deref(), Some(pair.asked.as_str()));

            asker.disconnect().await?;
            asked.disconnect().await
        })
        .await
    }
}
