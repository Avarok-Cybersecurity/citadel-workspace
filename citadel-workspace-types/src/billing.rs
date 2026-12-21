//! "Plan & billing" over a member's session: `OpenBillingPortal`, answered with
//! `BillingPortal(BillingPortalAnswer)`, and `OpenUpgradeCheckout`, answered with
//! `UpgradeCheckout(UpgradeCheckoutAnswer)`, which moves a Free workspace onto a paid plan.
//!
//! Who may open it is the server's decision, from the session's own account: the kernel asks
//! whether that account holds EditWorkspaceConfig at the workspace root, and a caller without it
//! is refused with `Error`, as every other permission-gated request is. The request carries
//! nothing a page could forge -- no CID, no workspace, no flag. Which subscription is opened is
//! the host's: a hosted tenant's object opens its own tenant's, and a server with no billing host
//! (a self-hosted one) answers `Error` that it has none.

use custom_debug::Debug;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What the host answered an admitted `OpenBillingPortal`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum BillingPortalAnswer {
    /// A Stripe billing portal session for this workspace's subscription. The URL is a bearer
    /// link to the subscription, so it goes to the caller alone and is never logged.
    Opened {
        #[debug(with = crate::secret_debug_fmt)]
        portal_url: String,
    },
    /// The workspace is on the Free plan: there is no subscription to manage.
    NoSubscription,
    /// The host has no billing, or no portal configuration, to open one with.
    NotConfigured,
    /// The host could not be asked, or failed; asking again may succeed.
    Unavailable { reason: String },
}

/// The paid plan a Free workspace asks to move onto. Every field is required: the server holds no
/// default plan. Which values are sold (tiers, intervals, seat ceilings, add-ons per tier) is the
/// billing catalogue's to decide, so the host checks them, not the kernel. The names are the
/// control plane's own (`control/plan-request.mjs`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UpgradePlan {
    pub tier: String,
    pub interval: String,
    pub seats: u32,
    pub storage_blocks: u32,
    pub link_packs: u32,
    pub chat_document_packs: u32,
}

/// What the host answered an admitted `OpenUpgradeCheckout`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum UpgradeCheckoutAnswer {
    /// A Stripe Checkout Session for the plan asked. Asking again for the same plan while it is
    /// open answers the same session; asking for another plan expires it first. The URL goes to
    /// the caller alone and is never logged.
    Opened {
        #[debug(with = crate::secret_debug_fmt)]
        checkout_url: String,
    },
    /// The workspace is not on the Free plan (or holds a subscription or a comp grant): its plan
    /// is changed in the billing portal instead.
    NotFree,
    /// A Checkout for this workspace was paid and the plan is being applied; there is nothing to
    /// open.
    Completing,
    /// The plan asked is not one the catalogue sells, and why.
    Refused { reason: String },
    /// The host takes no payments, or has no billing configured.
    NotConfigured,
    /// The host could not be asked, or failed; asking again may succeed.
    Unavailable { reason: String },
}

#[cfg(test)]
mod tests {
    use super::{BillingPortalAnswer, UpgradeCheckoutAnswer, UpgradePlan};

    #[test]
    fn the_upgrade_wire_names_are_the_ones_the_ui_and_host_read() {
        let plan = UpgradePlan {
            tier: "team".into(),
            interval: "month".into(),
            seats: 3,
            storage_blocks: 0,
            link_packs: 1,
            chat_document_packs: 0,
        };
        assert_eq!(
            serde_json::to_string(&plan).unwrap(),
            r#"{"tier":"team","interval":"month","seats":3,"storage_blocks":0,"link_packs":1,"chat_document_packs":0}"#
        );
        assert_eq!(
            serde_json::to_string(&UpgradeCheckoutAnswer::NotFree).unwrap(),
            r#""NotFree""#
        );
        let printed = format!(
            "{:?}",
            UpgradeCheckoutAnswer::Opened {
                checkout_url: "https://checkout.stripe.com/c/pay/secret".into(),
            }
        );
        assert!(!printed.contains("secret"), "{printed}");
    }

    #[test]
    fn the_wire_names_are_the_ones_the_ui_reads() {
        let opened = BillingPortalAnswer::Opened {
            portal_url: "https://billing.stripe.com/p/session/x".into(),
        };
        assert_eq!(
            serde_json::to_string(&opened).unwrap(),
            r#"{"Opened":{"portal_url":"https://billing.stripe.com/p/session/x"}}"#
        );
        assert_eq!(
            serde_json::to_string(&BillingPortalAnswer::NoSubscription).unwrap(),
            r#""NoSubscription""#
        );
    }

    #[test]
    fn the_portal_url_never_prints() {
        let printed = format!(
            "{:?}",
            BillingPortalAnswer::Opened {
                portal_url: "https://billing.stripe.com/p/session/secret".into(),
            }
        );
        assert!(!printed.contains("secret"), "{printed}");
        assert!(printed.contains("<redacted>"), "{printed}");
    }
}
