//! A first-party-style month view as a UI tree: pure, no I/O, no host calls.

use crate::civil::{days_from_civil, days_in_month, weekday, MONTHS, WEEKDAYS};
use ui_tree::{Kind, Node, Tone, UiAction, UiFrame, UiOp};

pub struct Calendar {
    year: i32,
    month: u32,
    selected: u32,
    events: Vec<(i32, String)>,
    seq: u32,
}

fn node(key: impl Into<String>, kind: Kind, children: Vec<Node>) -> Node {
    Node {
        key: key.into(),
        kind,
        children,
    }
}

fn text(key: impl Into<String>, t: impl Into<String>, tone: Tone) -> Node {
    node(
        key,
        Kind::Text {
            text: t.into(),
            tone,
        },
        vec![],
    )
}

fn button(key: &str, label: impl Into<String>, action: &str, selected: bool) -> Node {
    let kind = Kind::Button {
        label: label.into(),
        action: action.into(),
        selected,
        emphasis: false,
    };
    node(key, kind, vec![])
}

impl Calendar {
    pub fn new(year: i32, month: u32, day: u32) -> Self {
        Self {
            year,
            month,
            selected: day,
            events: Vec::new(),
            seq: 0,
        }
    }

    fn title(&self) -> String {
        format!("{} {}", MONTHS[self.month as usize - 1], self.year)
    }

    fn selected_days(&self) -> i32 {
        days_from_civil(self.year, self.month, self.selected)
    }

    fn grid(&self) -> Node {
        let first = days_from_civil(self.year, self.month, 1);
        let mut cells: Vec<Node> = WEEKDAYS
            .iter()
            .map(|w| text(format!("wd:{}", &w[..3]), &w[..3], Tone::Muted))
            .collect();
        cells.extend((0..weekday(first)).map(|i| text(format!("pad:{i}"), "", Tone::Muted)));
        for d in 1..=days_in_month(self.year, self.month) {
            cells.push(button(
                &format!("day:{d}"),
                d.to_string(),
                &format!("day:{d}"),
                d == self.selected,
            ));
        }
        let kind = Kind::Grid {
            columns: 7,
            gap: 4,
            label: self.title(),
        };
        node("grid", kind, cells)
    }

    fn agenda(&self) -> Node {
        let day = self.selected_days();
        let items: Vec<Node> = self
            .events
            .iter()
            .filter(|(d, _)| *d == day)
            .enumerate()
            .map(|(i, (_, t))| text(format!("ev:{i}"), t.clone(), Tone::Normal))
            .collect();
        let items = if items.is_empty() {
            vec![text("ev:none", "No events", Tone::Muted)]
        } else {
            items
        };
        node(
            "agenda",
            Kind::List {
                label: "Events".into(),
            },
            items,
        )
    }

    fn agenda_title(&self) -> String {
        let wd = WEEKDAYS[weekday(self.selected_days())];
        format!("{wd} {} {}", self.selected, MONTHS[self.month as usize - 1])
    }

    fn root(&self) -> Node {
        let header = node(
            "header",
            Kind::Row { gap: 8 },
            vec![
                button("prev", "‹", "prev", false),
                node(
                    "title",
                    Kind::Heading {
                        text: self.title(),
                        level: 2,
                    },
                    vec![],
                ),
                button("next", "›", "next", false),
            ],
        );
        let field = Kind::TextField {
            label: "New event".into(),
            placeholder: "Add an event for this day".into(),
            submit_action: "add".into(),
        };
        node(
            "root",
            Kind::Column { gap: 12 },
            vec![
                header,
                self.grid(),
                node(
                    "agenda-title",
                    Kind::Heading {
                        text: self.agenda_title(),
                        level: 3,
                    },
                    vec![],
                ),
                self.agenda(),
                node("new-event", field, vec![]),
            ],
        )
    }

    fn next_seq(&mut self) -> u32 {
        self.seq += 1;
        self.seq
    }

    /// The first frame: the whole tree.
    pub fn full(&mut self) -> UiFrame {
        let node = self.root();
        UiFrame {
            seq: self.next_seq(),
            ops: vec![UiOp::Root { node }],
        }
    }

    /// The next frame after `a`, as a diff; `None` for an action this app does not know.
    pub fn act(&mut self, a: &UiAction) -> Option<UiFrame> {
        let month_changed = match (a.action.as_str(), a.value.as_deref()) {
            ("prev" | "next", _) => {
                let fwd = a.action == "next";
                let (y, m) = match (fwd, self.month) {
                    (true, 12) => (self.year + 1, 1),
                    (true, m) => (self.year, m + 1),
                    (false, 1) => (self.year - 1, 12),
                    (false, m) => (self.year, m - 1),
                };
                (self.year, self.month, self.selected) = (y, m, 1);
                true
            }
            ("add", Some(v)) if !v.trim().is_empty() => {
                self.events
                    .push((self.selected_days(), v.trim().chars().take(200).collect()));
                false
            }
            (act, _) => {
                let d: u32 = act.strip_prefix("day:")?.parse().ok()?;
                (1..=days_in_month(self.year, self.month))
                    .contains(&d)
                    .then_some(())?;
                self.selected = d;
                false
            }
        };
        let mut ops = vec![
            UiOp::Replace {
                key: "grid".into(),
                node: self.grid(),
            },
            UiOp::SetText {
                key: "agenda-title".into(),
                text: self.agenda_title(),
            },
            UiOp::Replace {
                key: "agenda".into(),
                node: self.agenda(),
            },
        ];
        if month_changed {
            ops.push(UiOp::SetText {
                key: "title".into(),
                text: self.title(),
            });
        }
        Some(UiFrame {
            seq: self.next_seq(),
            ops,
        })
    }
}
