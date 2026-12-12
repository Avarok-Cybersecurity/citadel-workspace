//! What the two built-in levels are called in a workspace whose schema was stored before they
//! were called spaces.
//!
//! `TreeSchema::default()` used to name its levels "Office" and "Room". Nobody is to read those
//! words again, but an administrator may name a level anything, "Office" included, and that name
//! stays. So a stored level needs telling apart: did somebody choose its name, or did the old
//! default write it there?
//!
//! - **Nothing stored.** Most workspaces: a schema is saved only when somebody changes it, so the
//!   default is read live and today's names come with it.
//! - **Stored, untouched.** Saving any one change saves every level, the untouched ones word for
//!   word as the old default had them. A level still carrying the old default's label, plural AND
//!   description prompt was never renamed, and gets today's words.
//! - **Stored, renamed.** Any of the three differs. The level is left exactly as it is. This also
//!   covers a level deliberately named "Office" from now on: its prompt is today's ("... of this
//!   space..."), or its author's own, never the retired one.
//!
//! Each level is judged alone, so renaming one leaves the other to follow the default.
//!
//! The decision is made when the schema is READ, in `get_tree_schema`, the only reader. Nothing
//! stored is rewritten, so an older server can still open the store.

use citadel_workspace_types::structs::{EntityTypeConfig, TreeSchema};

/// A level as `TreeSchema::default()` wrote it before its levels were called spaces: type name,
/// label, plural label, description prompt.
const RETIRED_LEVELS: [[&str; 4]; 2] = [
    [
        "Office",
        "Office",
        "Offices",
        "Describe the purpose of this office...",
    ],
    [
        "Room",
        "Room",
        "Rooms",
        "Describe the purpose of this room...",
    ],
];

fn never_renamed(level: &EntityTypeConfig) -> bool {
    RETIRED_LEVELS.contains(&[
        level.type_name.as_str(),
        level.label.as_str(),
        level.plural_label.as_str(),
        level.description_placeholder.as_str(),
    ])
}

/// `schema` with today's words on every built-in level nobody named.
pub(crate) fn with_current_level_names(mut schema: TreeSchema) -> TreeSchema {
    for current in TreeSchema::default().entity_type_configs {
        let used = schema
            .all_entity_types()
            .contains(&current.type_name.as_str());
        let stored = schema
            .entity_type_configs
            .iter_mut()
            .find(|level| level.type_name == current.type_name);
        match stored {
            Some(level) if never_renamed(level) => {
                level.label = current.label;
                level.plural_label = current.plural_label;
                level.description_placeholder = current.description_placeholder;
            }
            Some(_) => {}
            // A level in the rules with no words of its own was shown by its type name, "Office".
            None if used => schema.entity_type_configs.push(current),
            None => {}
        }
    }
    schema
}

/// A label inside a sentence: "Meeting Place" reads "meeting place", "HR" and "R&D" stay.
pub(crate) fn mid_sentence(label: &str) -> String {
    label
        .split(' ')
        .map(|word| {
            if word.chars().skip(1).any(char::is_uppercase) {
                word.to_string()
            } else {
                word.to_lowercase()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The default schema exactly as a server stored it before the levels were called spaces.
    fn stored_before() -> TreeSchema {
        serde_json::from_str(include_str!("../../../tests/fixtures/tree_schema.json"))
            .expect("the recorded schema reads")
    }

    fn label_pair<'a>(schema: &'a TreeSchema, type_name: &str) -> (&'a str, &'a str) {
        let level = schema
            .entity_type_configs
            .iter()
            .find(|c| c.type_name == type_name)
            .expect("the level has a config");
        (&level.label, &level.plural_label)
    }

    fn level_mut<'a>(schema: &'a mut TreeSchema, type_name: &str) -> &'a mut EntityTypeConfig {
        schema
            .entity_type_configs
            .iter_mut()
            .find(|c| c.type_name == type_name)
            .expect("the level has a config")
    }

    #[test]
    fn an_untouched_stored_default_is_called_spaces() {
        // Not vacuous: the recorded schema does say "Office" and "Room".
        assert_eq!(
            label_pair(&stored_before(), "Office"),
            ("Office", "Offices")
        );
        let read = with_current_level_names(stored_before());
        assert_eq!(label_pair(&read, "Office"), ("Space", "Spaces"));
        assert_eq!(label_pair(&read, "Room"), ("Space", "Spaces"));
        assert_eq!(label_pair(&read, "Workspace"), ("Workspace", "Workspaces"));
        assert!(read
            .entity_type_configs
            .iter()
            .all(|c| !c.description_placeholder.contains("office")
                && !c.description_placeholder.contains("room")));
    }

    #[test]
    fn a_renamed_level_keeps_its_name_and_the_other_follows_the_default() {
        let mut stored = stored_before();
        let office = level_mut(&mut stored, "Office");
        office.label = "Department".into();
        office.plural_label = "Departments".into();
        let read = with_current_level_names(stored);
        assert_eq!(label_pair(&read, "Office"), ("Department", "Departments"));
        assert_eq!(label_pair(&read, "Room"), ("Space", "Spaces"));
    }

    #[test]
    fn a_level_named_office_on_purpose_stays_an_office() {
        // Renamed from today's default, so it carries today's prompt.
        let mut stored = TreeSchema::default();
        let office = level_mut(&mut stored, "Office");
        office.label = "Office".into();
        office.plural_label = "Offices".into();
        let read = with_current_level_names(stored);
        assert_eq!(label_pair(&read, "Office"), ("Office", "Offices"));
    }

    #[test]
    fn changing_only_the_plural_is_a_choice() {
        let mut stored = stored_before();
        level_mut(&mut stored, "Room").plural_label = "Chambers".into();
        let read = with_current_level_names(stored);
        assert_eq!(label_pair(&read, "Room"), ("Room", "Chambers"));
    }

    #[test]
    fn a_new_icon_is_kept_and_is_not_a_rename() {
        let mut stored = stored_before();
        level_mut(&mut stored, "Office").icon = "folder".into();
        let mut read = with_current_level_names(stored);
        assert_eq!(label_pair(&read, "Office"), ("Space", "Spaces"));
        assert_eq!(level_mut(&mut read, "Office").icon, "folder");
    }

    #[test]
    fn a_built_in_level_stored_without_words_gets_the_default_ones() {
        let mut stored = stored_before();
        stored.entity_type_configs.clear();
        let read = with_current_level_names(stored);
        assert_eq!(label_pair(&read, "Office"), ("Space", "Spaces"));
    }

    #[test]
    fn another_schema_gains_no_levels() {
        let mut stored = TreeSchema::default();
        stored.entity_type_configs.clear();
        stored.rules = vec![citadel_workspace_types::structs::NestingRule {
            parent_type: "City".into(),
            allowed_child_types: vec!["Building".into()],
        }];
        assert!(with_current_level_names(stored)
            .entity_type_configs
            .is_empty());
    }

    #[test]
    fn a_label_is_lower_case_inside_a_sentence() {
        assert_eq!(mid_sentence("Space"), "space");
        assert_eq!(mid_sentence("Meeting Place"), "meeting place");
        assert_eq!(mid_sentence("HR Desk"), "HR desk");
        assert_eq!(mid_sentence("R&D"), "R&D");
    }
}
