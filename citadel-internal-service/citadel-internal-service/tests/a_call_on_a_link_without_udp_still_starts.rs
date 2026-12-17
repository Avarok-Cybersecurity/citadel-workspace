//! A call on a peer link that has no UDP channel still starts: the agent re-dials the link with
//! one (requests/media/redial.rs) and the call waits for it, as it waits for a path.
//!
//! The field report (2026-12-16): every open to a friend answered "this peer connection has no
//! usable UDP path ... reconnect to the peer to place a call", four times, and the call failed.
//! A link ends up with no UDP channel when it was dialled with UDP off (an older agent's or
//! page's dial, the register-then-connect chain), when every offer it carried was withdrawn, or
//! when the channel ended under it; each left the link unable to carry a call for as long as it
//! lasted. The link here is dialled with UDP off, the first of those, and the one a test can make
//! without reaching into the agent: the state the open meets is the same for all three.

#[cfg(test)]
mod tests {
    use crate::common::{
        connect_p2p_with_udp, media_open::open_media_with, register_p2p, setup_log,
        two_sessions_on_one_service,
    };
    use citadel_sdk::prelude::*;
    use std::error::Error;
    use std::time::Duration;

    /// A window's connect deadline: the re-dial must land inside it.
    const CONNECT_DEADLINE: Duration = Duration::from_secs(45);

    #[tokio::test(flavor = "multi_thread")]
    async fn a_call_on_a_link_dialled_without_udp_still_starts() -> Result<(), Box<dyn Error>> {
        setup_log();
        let ((mut tx0, mut rx0, cid0), (mut tx1, mut rx1, cid1)) =
            two_sessions_on_one_service("noudp").await?;
        let settings = default_session_security_settings();
        register_p2p(
            &mut tx0,
            &mut rx0,
            cid0,
            &mut tx1,
            &mut rx1,
            cid1,
            settings,
            None::<PreSharedKey>,
        )
        .await?;
        connect_p2p_with_udp(
            &mut tx0,
            &mut rx0,
            cid0,
            &mut tx1,
            &mut rx1,
            cid1,
            settings,
            None::<PreSharedKey>,
            UdpMode::Disabled,
        )
        .await?;

        let asked = open_media_with(&tx0, &mut rx0, cid0, cid1, None, CONNECT_DEADLINE).await;
        match asked.result {
            Ok(opened) => {
                assert_eq!(opened.peer_cid, cid1);
                assert!(opened.unreliable, "the call opened without a datagram path");
                println!("OPENED after {} ask(s)", asked.asks);
                Ok(())
            }
            Err(failed) => Err(format!(
                "a call on a link without UDP did not start ({} ask(s)): {}",
                asked.asks, failed.message
            )
            .into()),
        }
    }
}
