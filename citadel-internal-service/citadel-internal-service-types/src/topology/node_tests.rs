//! How a node's facts are summarised for the UI.

use super::*;

#[test]
fn nat_behaviour_summarises_the_nat_class() {
    let nat = |ip, port| NodeNatClass {
        ip_translation: ip,
        port_translation: port,
        ipv6_enabled: false,
    };
    use NodeIpTranslation as Ip;
    use NodePortTranslation as Port;
    let of = |n: NodeNatClass| NatBehaviour::of(Some(&n));
    assert_eq!(of(nat(Ip::Identity, Port::Identity)), NatBehaviour::Public);
    assert_eq!(
        of(nat(Ip::Constant, Port::DeltaConstantOffset)),
        NatBehaviour::Cone
    );
    assert_eq!(
        of(nat(Ip::Constant, Port::Unpredictable)),
        NatBehaviour::Symmetric
    );
    assert_eq!(
        of(nat(Ip::Unpredictable, Port::Identity)),
        NatBehaviour::Symmetric
    );
    assert_eq!(NatBehaviour::of(None), NatBehaviour::Unknown);
    assert_eq!(
        of(nat(Ip::Unpredictable, Port::Unpredictable)),
        NatBehaviour::Unknown,
        "unidentified is not symmetric"
    );
}
