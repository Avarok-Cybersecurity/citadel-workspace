use crate::civil::days_from_civil;
use crate::model::Calendar;
use ui_tree::{Kind, Tree, UiAction};

fn act(cal: &mut Calendar, tree: &mut Tree, action: &str, value: Option<&str>) {
    let seq = tree.seq().unwrap();
    let a = UiAction {
        seq,
        key: "k".into(),
        action: action.into(),
        value: value.map(Into::into),
    };
    tree.apply(cal.act(&a).unwrap()).unwrap();
}

fn heading(tree: &Tree, key: &str) -> String {
    let mut stack = vec![tree.root().unwrap()];
    while let Some(n) = stack.pop() {
        if n.key == key {
            if let Kind::Heading { text, .. } = &n.kind {
                return text.clone();
            }
        }
        stack.extend(n.children.iter());
    }
    panic!("no heading {key}");
}

#[test]
fn civil_days_match_known_dates() {
    assert_eq!(days_from_civil(1970, 1, 1), 0);
    assert_eq!(days_from_civil(2000, 3, 1), 11_017);
    assert_eq!(days_from_civil(2026, 12, 21), 20_808);
}

#[test]
fn every_frame_the_app_sends_passes_the_host_validator() {
    let mut cal = Calendar::new(2026, 12, 21);
    let mut tree = Tree::default();
    tree.apply(cal.full()).unwrap();
    assert_eq!(heading(&tree, "agenda-title"), "Monday 21 December");
    act(&mut cal, &mut tree, "next", None);
    assert_eq!(heading(&tree, "title"), "January 2027");
    act(&mut cal, &mut tree, "day:15", None);
    act(&mut cal, &mut tree, "add", Some("Standup"));
    assert_eq!(heading(&tree, "agenda-title"), "Friday 15 January");
    act(&mut cal, &mut tree, "prev", None);
    act(&mut cal, &mut tree, "prev", None);
    assert_eq!(heading(&tree, "title"), "November 2026");
}

#[test]
fn unknown_or_out_of_range_actions_send_nothing() {
    let mut cal = Calendar::new(2026, 2, 1);
    let a = |action: &str| UiAction {
        seq: 1,
        key: "k".into(),
        action: action.into(),
        value: None,
    };
    assert!(cal.act(&a("day:29")).is_none());
    assert!(cal.act(&a("launch")).is_none());
    assert!(cal.act(&a("add")).is_none());
}
