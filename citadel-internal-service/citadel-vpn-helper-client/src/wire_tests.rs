use citadel_vpn::{
    FirewallRule, IpNet, OnAgentGone, Plan, PlanRole, Step, Via, PLAN_VERSION, VPN_MTU,
};
use proptest::prelude::*;

use crate::wire::*;

pub(crate) fn plan() -> Plan {
    let resolvers = vec!["10.77.0.1".parse().unwrap()];
    Plan {
        version: PLAN_VERSION,
        role: PlanRole::Client,
        on_agent_gone: OnAgentGone::Hold,
        steps: vec![
            Step::OpenDevice { mtu: VPN_MTU },
            Step::AddAddress {
                addr: "10.77.0.9".parse().unwrap(),
                prefix: 16,
            },
            Step::AddRoute {
                net: IpNet::new("0.0.0.0".parse().unwrap(), 1).unwrap(),
                via: Via::Tunnel,
            },
            Step::SetDns {
                resolvers: resolvers.clone(),
            },
            Step::Firewall(FirewallRule::DnsOnlyTo { resolvers }),
            Step::Firewall(FirewallRule::TunnelOnly {
                local_network: true,
            }),
        ],
    }
}

fn apply() -> Request {
    Request::Apply(Apply {
        plan: plan(),
        carriers: vec!["203.0.113.7".parse().unwrap()],
        hold_limit_secs: 300,
        tunnel: 7,
    })
}

#[test]
fn every_request_round_trips_and_trailing_bytes_are_refused() {
    let all = [
        Request::Hello { protocol: 1 },
        apply(),
        Request::Stop,
        Request::Hold {
            workspace: Workspace::There,
        },
        Request::Alive {
            workspace: Workspace::Away { for_secs: 7 },
        },
        Request::EndHeard { tunnel: 7 },
        Request::AllowOn,
        Request::KeepOff,
    ];
    for request in all {
        let frame = encode(&request);
        let len = body_len(frame[..PREFIX].try_into().unwrap()).unwrap();
        assert_eq!(len, frame.len() - PREFIX);
        assert_eq!(decode::<Request>(&frame[PREFIX..]), Ok(request));
        let mut long = frame[PREFIX..].to_vec();
        long.push(0);
        assert!(matches!(
            decode::<Request>(&long),
            Err(FrameError::Decode(_))
        ));
    }
}

#[test]
fn a_network_with_host_bits_never_decodes() {
    // IpNet holds its bounds on the way in: 10.0.0.1/8 cannot be smuggled inside a route.
    let mut body = bincode::serialize(&apply()).unwrap();
    let good = bincode::serialize(&(std::net::IpAddr::from([0u8, 0, 0, 0]), 1u8)).unwrap();
    let bad = bincode::serialize(&(std::net::IpAddr::from([128u8, 0, 0, 1]), 1u8)).unwrap();
    let at = body
        .windows(good.len())
        .position(|w| w == good.as_slice())
        .unwrap();
    body[at..at + good.len()].copy_from_slice(&bad);
    assert!(matches!(
        decode::<Request>(&body),
        Err(FrameError::Decode(_))
    ));
}

#[test]
fn a_prefix_past_the_bound_is_refused() {
    assert_eq!(
        body_len(u32::MAX.to_be_bytes()),
        Err(FrameError::TooLong(u32::MAX))
    );
    assert_eq!(body_len(64u32.to_be_bytes()), Ok(64));
}

proptest! {
    // The fuzzing of the helper's reader (11 §11.3): any bytes, never a panic.
    #[test]
    fn the_reader_never_panics_on_any_bytes(bytes in proptest::collection::vec(any::<u8>(), 0..512)) {
        let _ = decode::<Request>(&bytes);
        let _ = decode::<Response>(&bytes);
    }

    // Mutations of a real request: whatever still decodes re-encodes to the same bytes.
    #[test]
    fn a_mutated_request_decodes_exactly_or_not_at_all(at in 0usize..400, byte in any::<u8>()) {
        let mut body = bincode::serialize(&apply()).unwrap();
        let i = at % body.len();
        body[i] = byte;
        if let Ok(request) = decode::<Request>(&body) {
            prop_assert_eq!(bincode::serialize(&request).unwrap(), body);
        }
    }
}

/// Hello and Stop (and their answers Update and Stopped) are the bytes every version of the agent
/// and the helper still understand: an agent that updated past its helper can always stop it.
#[test]
fn the_words_every_version_shares_never_change_shape() {
    let pinned: [(Vec<u8>, &[u8]); 4] = [
        (
            encode(&Request::Hello { protocol: 1 }),
            &[0, 0, 0, 6, 0, 0, 0, 0, 1, 0],
        ),
        (encode(&Request::Stop), &[0, 0, 0, 4, 2, 0, 0, 0]),
        (
            encode(&Response::Update { helper: 1 }),
            &[0, 0, 0, 6, 1, 0, 0, 0, 1, 0],
        ),
        (encode(&Response::Stopped), &[0, 0, 0, 4, 3, 0, 0, 0]),
    ];
    for (bytes, want) in pinned {
        assert_eq!(bytes, want);
    }
}
