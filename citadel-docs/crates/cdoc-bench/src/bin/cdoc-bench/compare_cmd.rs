//! `cdoc-bench compare --base RUN.json --base RUN.json --head RUN.json --head RUN.json
//!                     --budgets bench/budgets.toml --markdown OUT.md`
//! Writes the head-against-base section and fails when any metric regressed.

use crate::args::Args;
use crate::io;
use cdoc_bench::budget;
use cdoc_bench::compare::compare;
use cdoc_bench::schema::Report;
use std::path::Path;

fn reports(a: &Args, flag: &str) -> Result<Vec<Report>, String> {
    a.many(flag)?
        .iter()
        .map(|f| io::read_json(Path::new(f)))
        .collect()
}

pub fn compare_cmd(a: &Args) -> Result<bool, String> {
    let budgets = budget::parse(&io::read_text(Path::new(a.one("budgets")?))?)
        .map_err(|e| format!("bench/budgets.toml: {e}"))?;
    let c = compare(
        &reports(a, "base")?,
        &reports(a, "head")?,
        &budgets.regression,
    )
    .map_err(|e| e.to_string())?;
    let markdown = c.markdown(&budgets.regression);
    io::write(Path::new(a.one("markdown")?), markdown.as_bytes())?;
    println!("{markdown}");
    for r in c.regressed() {
        eprintln!(
            "RED {} regressed against main: median {} -> {} ns, p75 {} -> {} ns",
            r.metric, r.base.median_ns, r.head.median_ns, r.base.p75_ns, r.head.p75_ns
        );
    }
    let green = c.regressed().next().is_none();
    Ok(green)
}
