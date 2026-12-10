//! `inbox`: every problem report after a cursor, with its text, as one JSON object:
//!
//! ```text
//! { "reports": [{ id, received_at_ms, tenant, surface, contact, report }],
//!   "next": { "since_ms": <n>, "after_id": "br_..." } }
//! ```
//!
//! `next` is what to pass as `--since-ms` and `--after-id` the next time; with nothing new it is the
//! cursor it was given. The control plane keeps no read mark: the reader's cursor is the only one.
//! The asking is injected, so the paging is tested without a network.

use citadel_support_signature::SupportAction;
use serde_json::{json, Value};

/// After which report to read: those received after `since_ms`, and in that same millisecond those
/// whose id sorts after `after_id`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cursor {
    pub since_ms: u64,
    pub after_id: Option<String>,
}

impl Cursor {
    pub fn list(&self) -> SupportAction {
        SupportAction::ListBugReports {
            since_ms: self.since_ms,
            after_id: self.after_id.clone(),
        }
    }
}

/// Reads page after page until one comes back empty, fetching each report's text.
pub fn read(
    mut after: Cursor,
    mut ask: impl FnMut(SupportAction) -> Result<String, String>,
) -> Result<Value, String> {
    let mut reports = Vec::new();
    loop {
        let page = answer(&ask(after.list())?)?;
        let rows = page["reports"]
            .as_array()
            .ok_or("the list has no reports")?;
        let Some(last) = rows.last() else {
            return Ok(json!({
                "reports": reports,
                "next": { "since_ms": after.since_ms, "after_id": after.after_id },
            }));
        };
        let next = cursor_of(last)?;
        if next == after {
            return Err("the list did not move past its own cursor".into());
        }
        for row in rows {
            let id = cursor_of(row)?.after_id.ok_or("a report has no id")?;
            reports.push(with_text(&ask(SupportAction::FetchBugReport { id })?)?);
        }
        after = next;
    }
}

fn answer(text: &str) -> Result<Value, String> {
    serde_json::from_str(text).map_err(|e| format!("the answer is not JSON: {e}"))
}

fn cursor_of(row: &Value) -> Result<Cursor, String> {
    match (row["received_at_ms"].as_u64(), row["id"].as_str()) {
        (Some(since_ms), Some(id)) => Ok(Cursor {
            since_ms,
            after_id: Some(id.to_string()),
        }),
        _ => Err("a listed report has no id or time".into()),
    }
}

/// One fetched report, its stored body (JSON text) opened as `report`.
fn with_text(text: &str) -> Result<Value, String> {
    let mut fetched = answer(text)?["report"].take();
    let row = fetched.as_object_mut().ok_or("the answer has no report")?;
    let body = row.remove("body").ok_or("the report has no body")?;
    row.insert(
        "report".into(),
        answer(body.as_str().ok_or("the body is not text")?)?,
    );
    Ok(fetched)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: &str, at: u64) -> Value {
        json!({ "id": id, "received_at_ms": at, "surface": "menu" })
    }

    /// A control plane holding `rows`, listing two at a time after the cursor, as support.mjs does.
    fn plane(rows: Vec<Value>) -> impl FnMut(SupportAction) -> Result<String, String> {
        move |action| {
            Ok(match action {
                SupportAction::ListBugReports { since_ms, after_id } => {
                    let after = (since_ms, after_id.unwrap_or_else(|| "~".into()));
                    let page: Vec<&Value> = rows
                        .iter()
                        .filter(|r| {
                            let at = r["received_at_ms"].as_u64().expect("a time");
                            (at, r["id"].as_str().expect("an id").to_string()) > after
                        })
                        .take(2)
                        .collect();
                    json!({ "reports": page }).to_string()
                }
                SupportAction::FetchBugReport { id } => {
                    json!({ "report": { "id": id, "body": json!({ "note": format!("text of {id}") }).to_string() } })
                        .to_string()
                }
                other => panic!("{other:?}"),
            })
        }
    }

    fn start(since_ms: u64) -> Cursor {
        Cursor {
            since_ms,
            after_id: None,
        }
    }

    #[test]
    fn every_page_is_read_with_its_text_even_when_reports_share_a_millisecond() {
        let held = vec![
            row("br_a", 5),
            row("br_b", 9),
            row("br_c", 9),
            row("br_d", 9),
            row("br_e", 12),
        ];
        let out = read(start(5), plane(held)).expect("read");
        let notes: Vec<&str> = out["reports"]
            .as_array()
            .expect("reports")
            .iter()
            .map(|r| r["report"]["note"].as_str().expect("a note"))
            .collect();
        assert_eq!(
            notes,
            [
                "text of br_b",
                "text of br_c",
                "text of br_d",
                "text of br_e"
            ]
        );
        assert_eq!(out["next"], json!({ "since_ms": 12, "after_id": "br_e" }));
    }

    #[test]
    fn with_nothing_new_the_cursor_stays_where_it_was() {
        let out = read(start(12), plane(vec![row("br_a", 5)])).expect("read");
        assert_eq!(
            out,
            json!({ "reports": [], "next": { "since_ms": 12, "after_id": null } })
        );
    }

    #[test]
    fn a_refusal_or_a_list_that_never_moves_is_an_error_not_an_empty_inbox() {
        assert!(read(start(0), |_| Err("answered 401".into())).is_err());
        let stuck = |_| Ok(json!({ "reports": [row("br_a", 1)] }).to_string());
        let at_a = Cursor {
            since_ms: 1,
            after_id: Some("br_a".into()),
        };
        assert!(read(at_a, stuck).is_err());
        assert!(read(start(0), |_| Ok("{}".into())).is_err());
    }
}
