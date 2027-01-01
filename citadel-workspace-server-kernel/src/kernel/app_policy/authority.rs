//! Whose rules an editor may change: a role's or a person's only below the editor's position,
//! never the editor's own, and everyone's by any editor. The Owner is held to it too, which
//! `role_edits::outranks` is not: an Owner may edit any role, and no Owner's rules.

use citadel_workspace_types::app_policy::PolicySubject;
use citadel_workspace_types::app_policy_answers::PolicyRefusal;
use citadel_workspace_types::roles::RoleDefinition;
use std::collections::BTreeMap;

/// The editor, and what the ladder reads about the others.
pub struct Editor<'a> {
    pub username: &'a str,
    pub role: &'a RoleDefinition,
    /// Position by role id.
    pub roles: BTreeMap<String, u16>,
    /// The position of each member's role, by username; 0 for one who holds none.
    pub members: BTreeMap<String, u16>,
}

impl Editor<'_> {
    fn position_of(&self, subject: &PolicySubject) -> Option<u16> {
        match subject {
            PolicySubject::Everyone => None,
            PolicySubject::Role(id) => self.roles.get(id).copied(),
            PolicySubject::Member(username) => self.members.get(username).copied(),
        }
    }

    /// Whether `subject` names a role or member of the workspace, or everyone.
    pub fn exists(&self, subject: &PolicySubject) -> bool {
        *subject == PolicySubject::Everyone || self.position_of(subject).is_some()
    }

    pub fn may_edit(&self, subject: &PolicySubject) -> Result<(), PolicyRefusal> {
        if *subject == PolicySubject::Everyone {
            return Ok(());
        }
        let position = self
            .position_of(subject)
            .ok_or_else(|| PolicyRefusal::NoSuchSubject(subject.clone()))?;
        let own = *subject == PolicySubject::Member(self.username.to_string());
        if own || position >= self.role.position {
            return Err(PolicyRefusal::NotBelowYou(subject.clone()));
        }
        Ok(())
    }
}
