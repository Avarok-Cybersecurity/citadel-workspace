//! Where an app appears: the closed set of surfaces a manifest declares, signed with it, and the
//! subset an installer turns on. The server verifies both, so an app is never drawn on a surface
//! its signed manifest did not declare, nor on one its installer turned off.

use crate::apps::ScopeKind;
use crate::apps_install::AppsRefusal;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum AppSurface {
    /// A document's editor region.
    CanvasPane,
    /// A zone inside a document (`<AppZone app=.. />`).
    MdZone,
    /// Its own tab: in a space's pane beside its page and chat, or in a chat's or the
    /// Scratchpad's tab row. The wire name predates chats holding apps.
    NodeTab,
    /// A space's whole page, in place of a document (node-page-abi §1).
    NodePage,
    /// A panel beside a space or a chat, which the member closes or folds; a sheet on a phone.
    SidePanel,
    /// A compact control in a space's or a chat's header; under "More actions" on a phone.
    TopBar,
    /// Inside a conversation, among its messages.
    ChatCard,
    /// A window of a member's desktop in a space.
    DesktopWindow,
}

impl AppSurface {
    /// Whether an install of `kind` puts the app somewhere this surface is drawn. A space's page
    /// is a space's; a conversation's inside is a chat's or the Scratchpad's; a tab, a panel and
    /// a header control are in both. A desktop is a member's own, in a space: every install that
    /// reaches them outside a chat reaches it.
    pub fn drawn_at(self, kind: &ScopeKind) -> bool {
        let conversation = matches!(
            kind,
            ScopeKind::SelfOnly | ScopeKind::GroupChat | ScopeKind::PeerChat
        );
        match self {
            Self::CanvasPane | Self::MdZone => true,
            Self::NodePage => kind.reaches_a_node(),
            Self::NodeTab | Self::SidePanel | Self::TopBar => kind.reaches_a_node() || conversation,
            Self::ChatCard => conversation,
            Self::DesktopWindow => !matches!(kind, ScopeKind::GroupChat | ScopeKind::PeerChat),
        }
    }
}

/// The surfaces an installer turned off some of, for one install (`ListSurfaceChoices`). An
/// install with no choice listed has every surface its manifest declares.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SurfaceChoice {
    pub install_id: String,
    /// The surfaces turned on, in the manifest's order; never empty.
    pub surfaces: Vec<AppSurface>,
}

/// What to keep of an installer's choice of surfaces: nothing when they made none or turned on
/// every declared surface, else the ones turned on in the manifest's order. A choice that turns
/// on nothing, or a surface the manifest does not declare, is refused.
pub fn chosen_surfaces(
    declared: &[AppSurface],
    chosen: Option<&[AppSurface]>,
) -> Result<Option<Vec<AppSurface>>, AppsRefusal> {
    let Some(chosen) = chosen else {
        return Ok(None);
    };
    if chosen.is_empty() {
        return Err(AppsRefusal::NoSurfaceChosen);
    }
    if let Some(stray) = chosen.iter().find(|s| !declared.contains(s)) {
        return Err(AppsRefusal::SurfaceNotDeclared(*stray));
    }
    let on: Vec<AppSurface> = declared
        .iter()
        .copied()
        .filter(|s| chosen.contains(s))
        .collect();
    Ok((on.len() < declared.len()).then_some(on))
}
