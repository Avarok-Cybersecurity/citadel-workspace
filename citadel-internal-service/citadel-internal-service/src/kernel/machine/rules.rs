//! What a reading means: when the next is due, and the figures a page is shown. Pure.

use super::CpuUse;
use std::time::Duration;

/// However many windows ask, the computer is read no more often than this.
pub(super) const SAMPLE_EVERY: Duration = Duration::from_secs(1);
/// CPU use covers the time since the reading before. Past this the page had stopped looking, and
/// an average over its absence is not what the computer is doing now.
pub(super) const COVERS_NOW: Duration = Duration::from_secs(10);

pub(super) fn is_due(age: Option<Duration>) -> bool {
    age.is_none_or(|age| age >= SAMPLE_EVERY)
}

pub(super) fn covers_now(age: Option<Duration>) -> bool {
    age.is_some_and(|age| age <= COVERS_NOW)
}

fn percent(of: f32) -> f32 {
    if of.is_finite() {
        of.clamp(0.0, 100.0)
    } else {
        0.0
    }
}

pub(super) fn cpu_use(cores: &[f32]) -> Option<CpuUse> {
    if cores.is_empty() {
        return None;
    }
    let per_core: Vec<f32> = cores.iter().copied().map(percent).collect();
    let percent = per_core.iter().sum::<f32>() / per_core.len() as f32;
    Some(CpuUse { percent, per_core })
}

/// A program's use of one core, as a share of all `cores`.
pub(super) fn of_all_cores(core_percent: f32, cores: usize) -> f32 {
    percent(core_percent / cores.max(1) as f32)
}

/// The system as its owner calls it: a Mac's kernel says "Darwin".
pub(super) fn system_name(said: Option<&str>) -> String {
    match said {
        Some("Darwin") => "macOS".to_string(),
        Some(name) if !name.trim().is_empty() => name.trim().to_string(),
        _ => std::env::consts::OS.to_string(),
    }
}
