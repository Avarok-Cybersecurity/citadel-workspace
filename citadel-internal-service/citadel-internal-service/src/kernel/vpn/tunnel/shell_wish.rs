//! What the tunnel asks of its server and takes from it, as the account's choice about records
//! changes while it opens and runs.

use citadel_sdk::vpn::citadel_vpn::Want;
use citadel_sdk::vpn::Wishes;
use std::future::Future;
use tokio::sync::watch;

use crate::kernel::vpn::my_records::MyRecords;

/// Runs `run` with the wishes of an account that lets servers keep `mine`, toward `server`.
pub(super) async fn wishing<F: Future>(
    mut mine: watch::Receiver<MyRecords>,
    (server, want): (u64, Want),
    run: impl FnOnce(Wishes) -> F,
) -> F::Output {
    let (wish, wishes) = watch::channel(mine.borrow_and_update().wish(server, want));
    let run = run(wishes.into());
    tokio::pin!(run);
    loop {
        tokio::select! {
            // First: nothing leaves after a change that it may not.
            biased;
            Ok(()) = mine.changed() => {
                let _was = wish.send_replace(mine.borrow_and_update().wish(server, want));
            }
            ended = &mut run => return ended,
        }
    }
}
