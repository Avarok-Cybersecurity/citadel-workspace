//! A session that lost its server for longer than the server keeps it signs in again, and its
//! link with a contact resumes by proof. The link then leaves the server relay again and brings
//! a new datagram channel, which the next call uses: from either end, without a new dial.
//!
//! Over the real SDK (`carried_contact_support`).

use crate::carried::{pair, Heals, Routes};
use crate::supervised::call::open_call_from;
use std::error::Error;
use std::time::Duration;

#[tokio::test(flavor = "multi_thread")]
async fn a_contact_whose_link_resumed_can_be_called_from_either_end() -> Result<(), Box<dyn Error>>
{
    let mut pair = pair(Routes::Every, Duration::from_secs(120), Heals::AsShipped).await?;
    let told_at_the_drop = pair.a_loses_its_server().await?;
    let told_after = pair
        .a_reaches_b(b"after the outage", Duration::from_secs(40))
        .await?;
    assert!(
        !told_at_the_drop && !told_after,
        "the link ended instead of resuming: this proves nothing of a resumed one"
    );
    let (cid_a, cid_b) = (pair.cid_a, pair.cid_b);
    let (sink, stream) = &mut pair.a;
    open_call_from((sink, stream), cid_a, cid_b)
        .await
        .map_err(|why| format!("from the end that signed in again: {why}"))?;
    let (sink, stream) = &mut pair.b;
    open_call_from((sink, stream), cid_b, cid_a)
        .await
        .map_err(|why| format!("from the end that waited: {why}"))?;
    Ok(())
}
