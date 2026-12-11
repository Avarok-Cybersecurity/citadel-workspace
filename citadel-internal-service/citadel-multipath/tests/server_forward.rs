//! Relay, the directory, who may do what, and what the notifier is told.

mod server;

use citadel_multipath::path::{DeviceKey, ForwardOutcome};
use citadel_multipath::plan::Presence;
use citadel_multipath::server::{
    is_server_frame, refuse, Answer, Conversation, Op, Refusal, ServerFrame,
};
use citadel_multipath::{Cid, Cursor};
use futures::executor::block_on;
use server::{dev, env, served_list, Server, Told, MAX_KEY_BYTES, ROOMY};

fn answer(frame: ServerFrame) -> Result<Answer, Refusal> {
    match frame {
        ServerFrame::Reply { answer, .. } => answer,
        other => panic!("{other:?}"),
    }
}

fn forward(s: &mut Server, n: u8) -> Result<Answer, Refusal> {
    let op = Op::Forward {
        to: dev(2),
        env: env(dev(1), dev(2), n, None, 8),
        conversation: Conversation::Direct,
    };
    answer(s.call(dev(1), op))
}

#[test]
fn a_relay_to_a_live_device_is_forwarded_and_stores_nothing() {
    let mut s = Server::new(ROOMY);
    s.online(dev(2), true);
    assert_eq!(
        forward(&mut s, 1),
        Ok(Answer::Forwarded(ForwardOutcome::Forwarded))
    );
    let forwarded = s.service.router.forwarded.borrow();
    assert!(
        matches!(forwarded[&dev(2)].as_slice(), [ServerFrame::Forwarded(e)] if e.header.id.0 == [1; 16])
    );
    assert_eq!(s.service.store.len(dev(2)), 0);
    assert!(s.told().is_empty(), "a live device is not woken");
}

#[test]
fn a_relay_to_an_offline_device_is_stored_and_wakes_it() {
    let mut s = Server::new(ROOMY);
    match forward(&mut s, 1) {
        Ok(Answer::Forwarded(ForwardOutcome::Stored(d))) => assert_eq!(d.pointer.cursor, Cursor(1)),
        other => panic!("{other:?}"),
    }
    assert_eq!(s.service.store.len(dev(2)), 1);
    assert!(
        matches!(s.told().as_slice(), [Told::Deposited(d, Cursor(1), _, Conversation::Direct)] if *d == dev(2))
    );
}

#[test]
fn every_deposit_for_an_offline_device_is_told_with_its_cursor() {
    let mut s = Server::new(ROOMY);
    for n in 1..=3 {
        forward(&mut s, n).expect("stored");
    }
    let cursors: Vec<u64> = s
        .told()
        .iter()
        .map(|t| match t {
            Told::Deposited(_, c, _, _) => c.0,
            other => panic!("{other:?}"),
        })
        .collect();
    assert_eq!(
        cursors,
        [1, 2, 3],
        "the notifier coalesces; the server tells it every one"
    );
}

#[test]
fn a_deposit_for_a_live_device_does_not_wake_it() {
    let mut s = Server::new(ROOMY);
    s.online(dev(2), true);
    let op = Op::Deposit {
        to: dev(2),
        env: env(dev(1), dev(2), 1, None, 8),
        ttl: None,
        conversation: Conversation::Direct,
    };
    answer(s.call(dev(1), op)).expect("stored");
    assert!(s.told().is_empty());
}

#[test]
fn an_ack_is_told_to_the_notifier() {
    let mut s = Server::new(ROOMY);
    forward(&mut s, 1).expect("stored");
    answer(s.call(dev(2), Op::Ack { up_to: Cursor(1) })).expect("acked");
    assert_eq!(s.told().last(), Some(&Told::Acked(dev(2), Cursor(1))));
}

#[test]
fn nobody_deposits_or_relays_in_another_devices_name() {
    let mut s = Server::new(ROOMY);
    let spoofed = env(dev(3), dev(2), 1, None, 8);
    for op in [
        Op::Forward {
            to: dev(2),
            env: spoofed.clone(),
            conversation: Conversation::Direct,
        },
        Op::Deposit {
            to: dev(2),
            env: spoofed,
            ttl: None,
            conversation: Conversation::Direct,
        },
        Op::Deposit {
            to: dev(3),
            env: env(dev(1), dev(2), 2, None, 8),
            ttl: None,
            conversation: Conversation::Direct,
        },
    ] {
        assert_eq!(answer(s.call(dev(1), op)), Err(Refusal::NotYours));
    }
    assert_eq!(s.service.store.len(dev(2)), 0);
    assert_eq!(s.service.store.len(dev(3)), 0);
}

#[test]
fn a_device_takes_and_acks_only_its_own_mailbox() {
    let mut s = Server::new(ROOMY);
    forward(&mut s, 1).expect("stored for 2");
    match answer(s.call(
        dev(3),
        Op::Take {
            after: Cursor(0),
            max: 10,
        },
    )) {
        Ok(Answer::Taken(batch)) => assert!(batch.0.is_empty(), "3 sees nothing of 2's"),
        other => panic!("{other:?}"),
    }
    answer(s.call(dev(3), Op::Ack { up_to: Cursor(10) })).expect("acks its own, empty, box");
    assert_eq!(s.service.store.len(dev(2)), 1, "2's item is untouched");
}

#[test]
fn the_directory_lists_published_keys_with_presence() {
    let mut s = Server::new(ROOMY);
    answer(s.call(
        dev(2),
        Op::Publish {
            key: DeviceKey(vec![2; 64]),
        },
    ))
    .expect("published");
    s.online(dev(2), true);
    match answer(s.call(dev(1), Op::Devices { cid: Cid(2) })) {
        Ok(Answer::Devices(set, list)) => {
            assert_eq!(
                list,
                Some(served_list(Cid(2))),
                "the account's list, with it"
            );
            assert_eq!(set.0.len(), 1);
            assert_eq!(set.0[0].key, DeviceKey(vec![2; 64]), "the newest key");
            assert_eq!(set.0[0].presence, Presence::Online);
        }
        other => panic!("{other:?}"),
    }
    s.online(dev(2), false);
    match answer(s.call(dev(1), Op::Devices { cid: Cid(2) })) {
        Ok(Answer::Devices(set, _)) => assert_eq!(set.0[0].presence, Presence::Offline),
        other => panic!("{other:?}"),
    }
}

#[test]
fn a_key_over_the_servers_bound_is_refused() {
    let mut s = Server::new(ROOMY);
    let op = Op::Publish {
        key: DeviceKey(vec![2; MAX_KEY_BYTES as usize + 1]),
    };
    assert_eq!(
        answer(s.call(dev(2), op)),
        Err(Refusal::KeyTooLarge { max: MAX_KEY_BYTES })
    );
}

#[test]
fn only_tagged_requests_are_answered() {
    let s = Server::new(ROOMY);
    assert!(
        !is_server_frame(br#"{"Request":{}}"#),
        "workspace JSON is not ours"
    );
    assert!(block_on(s.service.handle(dev(1), br#"{"Request":{}}"#)).is_none());
    let relayed = ServerFrame::Forwarded(env(dev(1), dev(2), 1, None, 8)).encode();
    assert!(is_server_frame(&relayed));
    assert!(
        block_on(s.service.handle(dev(1), &relayed)).is_none(),
        "not a request"
    );
}

#[test]
fn the_notifier_is_told_whose_conversation_a_deposit_is() {
    let mut s = Server::new(ROOMY);
    let op = Op::Forward {
        to: dev(2),
        env: env(dev(1), dev(2), 1, None, 8),
        conversation: Conversation::Group,
    };
    answer(s.call(dev(1), op)).expect("stored");
    assert!(matches!(
        s.told().as_slice(),
        [Told::Deposited(_, _, _, Conversation::Group)]
    ));
}

#[test]
fn a_server_without_a_mailbox_refuses_requests_and_nothing_else() {
    let request = ServerFrame::Request {
        id: 9,
        op: Op::Ack { up_to: Cursor(1) },
    }
    .encode();
    let reply = refuse(&request, Refusal::Unavailable).expect("a request is answered");
    assert_eq!(
        ServerFrame::decode(&reply),
        Ok(ServerFrame::Reply {
            id: 9,
            answer: Err(Refusal::Unavailable)
        })
    );
    let relayed = ServerFrame::Forwarded(env(dev(1), dev(2), 1, None, 8)).encode();
    assert_eq!(refuse(&relayed, Refusal::Unavailable), None);
}
