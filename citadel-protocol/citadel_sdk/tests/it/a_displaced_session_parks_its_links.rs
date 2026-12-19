//! Reattach v3 for P2P (`docs/plans/zero-rtt-resumption/P2P.md` §6.1): a session the server still
//! holds, displaced by the same device's newer sign-in, ends involuntarily, so its peers are sent
//! the park mark, as when a hold's grace runs out. The other end parks without its server's grace
//! ever passing, and the new session resumes the link by proof. Neither application sees a
//! disconnect.
//!
//! Over a real server and a real relayed link, with real ML-DSA-65 identity keys.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::half_open::{
        login_after_local_teardown, server_teardown_notices, standard, PASSWORD,
    };
    use crate::relay_pair::park::{run_parked, End};
    use crate::relay_pair::resign::{heal_runs_out, next};
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use std::sync::Arc;

    const FROM_THE_NEW_SESSION: &[u8] = b"from the new session";
    const FROM_THE_PARKED_END: &[u8] = b"from the parked end";

    /// Its heal runs out with the server unreachable, so the server still holds its session when
    /// it signs in again: the sign-in displaces it.
    async fn displaces_its_held_session(end: End) -> Result<(), NetworkError> {
        let (mut tx, mut rx) = (end.tx, end.rx);
        end.proxy.refuse(true);
        end.proxy.cut();
        heal_runs_out(&end.state, &end.clock).await;
        end.proxy.refuse(false);
        let fresh =
            login_after_local_teardown(&end.remote, &end.usernames[0], PASSWORD, standard(false))
                .await?;
        tx.send(SecBuffer::from(FROM_THE_NEW_SESSION)).await?;
        let reply = next(&mut rx, "the parked end's reply").await;
        assert_eq!(reply.as_ref(), FROM_THE_PARKED_END);
        assert_eq!(server_teardown_notices(&end.state), 0, "the link ended");
        wait_for_peers().await;
        drop(fresh);
        Ok(())
    }

    /// Its server's clock never moves: only the displacement can park its link.
    async fn parks_on_the_displacement(end: End) -> Result<(), NetworkError> {
        let (cell, mut tx, mut rx) = (end.cell, end.tx, end.rx);
        let joined = cell
            .routes_joined_by_proof()
            .expect("the link resumes by proof");
        let got = next(&mut rx, "the new session's message").await;
        assert_eq!(got.as_ref(), FROM_THE_NEW_SESSION);
        assert!(!cell.is_parked(), "the resumed link is still parked");
        assert_eq!(
            cell.routes_joined_by_proof(),
            Some(joined + 1),
            "the link was not joined by one proof"
        );
        tx.send(SecBuffer::from(FROM_THE_PARKED_END)).await?;
        assert_eq!(server_teardown_notices(&end.state), 0, "the link ended");
        wait_for_peers().await;
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_session_displaced_by_its_own_sign_in_parks_its_links_which_resume() {
        run_parked(Arc::new(|end: End| {
            Box::pin(async move {
                match end.me {
                    0 => displaces_its_held_session(end).await,
                    _ => parks_on_the_displacement(end).await,
                }
            })
        }))
        .await;
    }
}
