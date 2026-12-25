//! The menu-bar app's network row and "Network" switch over the real SDK: only the launch token
//! reads or changes them, the switch changes the signed-in account's own stored Volunteer Mode
//! (what that account's window then reads), and the counters are the agent's real traffic.

#[cfg(test)]
mod tests {
    use crate::common::agent_ilm::*;
    use crate::common::{open_localhost_connection, setup_log, TEST_NOTICE_TOKEN};
    use citadel_internal_service_types::{
        InternalServiceRequest, InternalServiceResponse, NetworkUsage, VolunteerSettings,
    };
    use uuid::Uuid;

    fn ask(token: &str) -> InternalServiceRequest {
        InternalServiceRequest::NoticeNetworkUsage {
            request_id: Uuid::new_v4(),
            token: token.into(),
        }
    }

    fn switch(token: &str, enabled: bool) -> InternalServiceRequest {
        InternalServiceRequest::NoticeSetVolunteering {
            request_id: Uuid::new_v4(),
            token: token.into(),
            enabled,
        }
    }

    fn usage(answer: InternalServiceResponse) -> NetworkUsage {
        match answer {
            InternalServiceResponse::NoticeNetworkUsage(usage) => usage,
            other => panic!("no network usage: {other:?}"),
        }
    }

    /// What the account's own window reads.
    async fn held(world: &mut HostedPair) -> VolunteerSettings {
        let get = InternalServiceRequest::GetVolunteerSettings {
            request_id: Uuid::new_v4(),
            cid: world.alice.2,
        };
        match answered(&world.alice.0, &mut world.alice.1, get).await {
            InternalServiceResponse::VolunteerSettings(info) => info.settings,
            other => panic!("the window could not read it: {other:?}"),
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn the_switch_changes_the_accounts_own_choice_and_only_the_launch_token_may() {
        setup_log();
        let mut world = hosted_pair().await;
        let mut app = open_localhost_connection(world.alice_addr).await.unwrap();
        for refused in [ask("a guess"), switch("a guess", true)] {
            let answer = answered(&app.0, &mut app.1, refused).await;
            assert!(
                matches!(answer, InternalServiceResponse::NoticeFailure(_)),
                "{answer:?}"
            );
        }
        assert!(
            !held(&mut world).await.mode.enabled,
            "a guess changed nothing"
        );

        let before = usage(answered(&app.0, &mut app.1, ask(TEST_NOTICE_TOKEN)).await);
        assert_eq!(
            (before.signed_in, before.volunteering),
            (1, 0),
            "{before:?}"
        );
        assert!(
            before.personal.sent > 0 && before.personal.received > 0,
            "signing in and connecting to Bob is the agent's own traffic: {before:?}"
        );

        let on = usage(answered(&app.0, &mut app.1, switch(TEST_NOTICE_TOKEN, true)).await);
        assert_eq!(on.volunteering, 1, "{on:?}");
        let mut expected = VolunteerSettings::UNCHOSEN;
        expected.mode.enabled = true;
        assert_eq!(
            held(&mut world).await,
            expected,
            "the window reads what the switch chose"
        );

        let off = usage(answered(&app.0, &mut app.1, switch(TEST_NOTICE_TOKEN, false)).await);
        assert_eq!(off.volunteering, 0, "{off:?}");
        assert_eq!(held(&mut world).await, VolunteerSettings::UNCHOSEN);
        assert!(
            off.personal.sent >= before.personal.sent
                && off.personal.received >= before.personal.received,
            "the counters only grow: {before:?} then {off:?}"
        );
    }
}
