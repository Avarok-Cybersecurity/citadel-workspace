use super::*;
use citadel_types::proto::{PathClasses, PlannedPath};

fn cfg(policy: TurnPolicy) -> TurnRelayConfig {
    TurnRelayConfig::new(vec![], policy)
}

fn shape(plan: &P2pPlan) -> Vec<(PathStage, Duration)> {
    plan.steps
        .iter()
        .map(|s| (s.step.stage(), s.timeout))
        .collect()
}

const D: PathStage = PathStage::Direct;
const T: PathStage = PathStage::Turn;
const LEGACY: Duration = Duration::from_secs(30);

/// (direct impossible, TURN policy, planned stages, plan kind)
type Row = (
    bool,
    Option<TurnPolicy>,
    Vec<(PathStage, Duration)>,
    PathPlanKind,
);

/// Without a stamped plan, every input plans exactly what `plan_p2p` planned before path
/// policies: the four plans DirectOnly, DirectThenRelay, RelayOnly and ServerOnly, 30 s a stage.
#[test]
fn without_a_stamped_plan_each_peer_plans_as_before() {
    let table: [Row; 6] = [
        (false, None, vec![(D, LEGACY)], PathPlanKind::DirectOnly),
        (true, None, vec![], PathPlanKind::ServerOnly),
        (
            false,
            Some(TurnPolicy::Fallback),
            vec![(D, LEGACY), (T, LEGACY)],
            PathPlanKind::DirectThenTurn,
        ),
        (
            true,
            Some(TurnPolicy::Fallback),
            vec![(T, LEGACY)],
            PathPlanKind::TurnOnly,
        ),
        (
            false,
            Some(TurnPolicy::RelayOnly),
            vec![(T, LEGACY)],
            PathPlanKind::TurnOnly,
        ),
        (
            true,
            Some(TurnPolicy::RelayOnly),
            vec![(T, LEGACY)],
            PathPlanKind::TurnOnly,
        ),
    ];
    for (direct_impossible, policy, steps, kind) in table {
        let plan = execution_plan(None, direct_impossible, policy.map(cfg));
        assert_eq!(shape(&plan), steps, "{direct_impossible} {policy:?}");
        assert_eq!(plan.kind(), kind, "{direct_impossible} {policy:?}");
        assert_eq!(
            shape(&plan_p2p(direct_impossible, policy.map(cfg))),
            steps,
            "plan_p2p itself is unchanged"
        );
    }
    assert_eq!(
        (LEGACY_DIRECT_TIMEOUT, LEGACY_TURN_TIMEOUT),
        (LEGACY, LEGACY)
    );
}

fn planned(kind: PathKind, secs: u64) -> PlannedPath {
    PlannedPath {
        kind,
        attempt_timeout: Duration::from_secs(secs),
        classes: PathClasses::ALL,
    }
}

fn stamped(paths: Vec<PlannedPath>) -> EffectivePlan {
    EffectivePlan {
        paths,
        forwarder: None,
    }
}

#[test]
fn a_stamped_plan_is_walked_in_order_with_each_paths_timeout() {
    let plan = stamped(vec![
        planned(PathKind::Turn, 7),
        planned(PathKind::Direct, 4),
        planned(PathKind::ServerRelay, 30),
    ]);
    // The local NAT verdict and TURN policy no longer decide: the server already did.
    let executed = execution_plan(Some(&plan), true, Some(cfg(TurnPolicy::Fallback)));
    assert_eq!(
        shape(&executed),
        [(T, Duration::from_secs(7)), (D, Duration::from_secs(4))]
    );
    assert_eq!(executed.kind(), PathPlanKind::TurnThenDirect);
}

#[test]
fn a_stamped_turn_step_needs_this_peers_turn_config() {
    let plan = stamped(vec![
        planned(PathKind::Direct, 5),
        planned(PathKind::Turn, 9),
        planned(PathKind::ServerRelay, 30),
    ]);
    let executed = execution_plan(Some(&plan), false, None);
    assert_eq!(shape(&executed), [(D, Duration::from_secs(5))]);
}

/// A server that stamps a direct path for a peer whose own config is relay-only (whatever its
/// offer said on the way) does not get its address revealed; Fallback is the control.
#[test]
fn a_stamped_direct_step_is_refused_by_a_relay_only_peer() {
    let plan = stamped(vec![
        planned(PathKind::Direct, 5),
        planned(PathKind::Turn, 9),
        planned(PathKind::ServerRelay, 30),
    ]);
    let relay_only = execution_plan(Some(&plan), false, Some(cfg(TurnPolicy::RelayOnly)));
    assert_eq!(shape(&relay_only), [(T, Duration::from_secs(9))]);
    let fallback = execution_plan(Some(&plan), false, Some(cfg(TurnPolicy::Fallback)));
    assert_eq!(
        shape(&fallback),
        [(D, Duration::from_secs(5)), (T, Duration::from_secs(9))]
    );
}

#[test]
fn a_stamped_plan_of_only_the_server_relay_tries_nothing() {
    let plan = stamped(vec![planned(PathKind::ServerRelay, 30)]);
    let executed = execution_plan(Some(&plan), false, Some(cfg(TurnPolicy::Fallback)));
    assert!(executed.is_server_only());
    assert_eq!(executed.kind(), PathPlanKind::ServerOnly);
}

#[test]
fn peer_relay_is_never_executed() {
    let plan = stamped(vec![
        planned(PathKind::PeerRelay, 5),
        planned(PathKind::ServerRelay, 30),
    ]);
    assert!(execution_plan(Some(&plan), false, None).is_server_only());
}

#[test]
fn only_a_pair_at_the_gate_whose_server_stamped_peer_relay_gets_its_stage_timeout() {
    let with = stamped(vec![
        planned(PathKind::Direct, 5),
        planned(PathKind::PeerRelay, 8),
        planned(PathKind::ServerRelay, 30),
    ]);
    let without = stamped(vec![
        planned(PathKind::Direct, 5),
        planned(PathKind::ServerRelay, 30),
    ]);
    let peer_relay = |plan: Option<&EffectivePlan>, takes_part| {
        execution_plan(plan, false, None)
            .with_peer_relay(plan, takes_part)
            .peer_relay
    };
    assert_eq!(peer_relay(Some(&with), true), Some(Duration::from_secs(8)));
    assert_eq!(peer_relay(Some(&with), false), None, "below the gate");
    assert_eq!(peer_relay(Some(&without), true), None, "not permitted");
    assert_eq!(peer_relay(None, true), None, "no server permitted it");
    let steps = execution_plan(Some(&with), false, None).with_peer_relay(Some(&with), true);
    assert_eq!(
        shape(&steps),
        [(D, Duration::from_secs(5))],
        "the campaign's steps are untouched"
    );
}

fn relay(expires_in: Option<u64>) -> TurnRelayConfig {
    let at = expires_in.map(|s| std::time::UNIX_EPOCH + Duration::from_secs(1_000 + s));
    let server = citadel_wire::udp_traversal::turn_relay::TurnServerCredential::new(
        "turns:turn.example:443?transport=tcp",
        "u",
        "c",
        at,
    )
    .expect("a valid TURN URL");
    TurnRelayConfig::new(vec![server], TurnPolicy::Fallback)
}

fn turn_expiry(plan: &P2pPlan) -> Vec<Option<std::time::SystemTime>> {
    plan.steps
        .iter()
        .filter_map(|s| match &s.step {
            PlanStep::Turn(c) => Some(c.servers.first().and_then(|s| s.expires_at)),
            PlanStep::Direct => None,
        })
        .collect()
}

/// A connection's plan is made at its key exchange, with relay credentials that expire within
/// the hour. A later attempt (a call re-arming a parked campaign) takes newer credentials when
/// it is given them, keeps the plan's steps, and never trades for older or empty ones.
#[test]
fn a_later_attempt_takes_relay_credentials_that_outlive_the_plans() {
    let mut plan = plan_p2p(false, Some(relay(Some(10))));
    let planned = turn_expiry(&plan);
    assert!(
        !plan.refresh_turn(&relay(Some(5))),
        "older credentials taken"
    );
    assert!(!plan.refresh_turn(&TurnRelayConfig::new(vec![], TurnPolicy::Fallback)));
    assert_eq!(turn_expiry(&plan), planned);

    assert!(plan.refresh_turn(&relay(Some(3_600))));
    assert_eq!(
        turn_expiry(&plan),
        turn_expiry(&plan_p2p(false, Some(relay(Some(3_600)))))
    );
    assert_eq!(
        plan.kind(),
        PathPlanKind::DirectThenTurn,
        "the steps stay as planned"
    );

    assert!(
        plan.refresh_turn(&relay(None)),
        "no expiry outlives every expiry"
    );
    assert!(!plan.refresh_turn(&relay(Some(99_999))));

    let mut direct_only = plan_p2p(false, None);
    assert!(
        !direct_only.refresh_turn(&relay(Some(3_600))),
        "a step not planned is not added"
    );
}
