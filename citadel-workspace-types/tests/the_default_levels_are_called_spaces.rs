//! People read a level's label; "Office" and "Room" are ids, kept because every stored node,
//! link and older client uses them.

use citadel_workspace_types::structs::TreeSchema;

#[test]
fn every_level_below_the_workspace_is_a_space() {
    let schema = TreeSchema::default();
    for type_name in ["Office", "Room"] {
        let level = schema
            .entity_type_configs
            .iter()
            .find(|c| c.type_name == type_name)
            .expect("the id is unchanged");
        assert_eq!(level.label, "Space");
        assert_eq!(level.plural_label, "Spaces");
        assert!(level.description_placeholder.contains("this space"));
    }
    assert_eq!(schema.label_for("Workspace"), "Workspace");
}

#[test]
fn a_level_without_words_goes_by_its_type_name() {
    assert_eq!(TreeSchema::default().label_for("Studio"), "Studio");
}
