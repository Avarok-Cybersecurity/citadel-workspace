//! SPIKE: native headless snapshot of the same zone, for CI layout checks.
//! `zone-snap --snap out.png --size 390x760` / `zone-snap --tree tree.json` (Rune's own flags).

#[cfg(not(target_arch = "wasm32"))]
fn main() {
    use calendar_app::model::Calendar;
    use std::rc::Rc;
    use ui_tree::{Tree, UiAction};
    use zone_host::view::{view, State};

    let mut tree = Tree::default();
    let mut cal = Calendar::new(2026, 12, 21);
    let first = cal.full();
    let seq = match tree.apply(first) {
        Ok(seq) => seq,
        Err(e) => panic!("the calendar's first frame was refused: {e:?}"),
    };
    let sink = Rc::new(|a: &UiAction| eprintln!("action {a:?}"));
    let mut state = State::new(sink);
    state.root = tree.root().cloned().map(std::sync::Arc::new);
    state.seq = seq;
    rune::AppSpec::without_init("Render zone", (390.0, 760.0), view)
        .with_state(state)
        .run();
}

#[cfg(target_arch = "wasm32")]
fn main() {}
