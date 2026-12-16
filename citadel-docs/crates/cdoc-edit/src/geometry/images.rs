//! The images drawn on a page, found among its lines: an image is a unit no run draws, so its
//! line has a stop on each side of it, and the layout draws it in a box from the first stop to
//! the second whose bottom is the line's baseline. Its box is the line's to hit, as far up as
//! the image reaches: a point over an image or beside it on its line is on that line, not on
//! the one above whose caret happens to be nearer.

use super::{Line, Stop};
use crate::position::Position;
use cdoc_layout::{CaretStop, Draw, Page, Pt100, Rect};

/// An image where it is drawn: the gaps before and after it, and the box it shows (a cropped
/// image's clip, not the whole picture scaled out around it).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ImageSpot {
    pub(crate) from: Position,
    pub(crate) to: Position,
    pub(crate) rect: Rect,
}

/// The boxes of the images drawn on `page`.
pub(super) fn boxes(page: &Page) -> Vec<Rect> {
    page.draws
        .iter()
        .filter_map(|d| match d {
            Draw::Image { rect, clip, .. } => Some(clip.unwrap_or(*rect)),
            _ => None,
        })
        .collect()
}

/// The images on `line` (whose stops are `raw`'s, in order), each raised into the line's reach.
pub(super) fn on_line(
    boxes: &[Rect],
    raw: &[CaretStop],
    line: &mut Line,
    out: &mut Vec<ImageSpot>,
) {
    if boxes.is_empty() {
        return;
    }
    for (i, pair) in raw.windows(2).enumerate() {
        let (a, b) = (pair[0], pair[1]);
        if b.gap != a.gap + 1 {
            continue;
        }
        let base = line.top..=line.bottom;
        let found = boxes
            .iter()
            .find(|r| r.x == a.x && r.width == b.x - a.x && base.contains(&(r.y + r.height)));
        if let (Some(rect), Some(from), Some(to)) =
            (found, line.stops.get(i), line.stops.get(i + 1))
        {
            line.reach = line.reach.min(rect.y);
            out.push(ImageSpot {
                from: from.pos,
                to: to.pos,
                rect: *rect,
            });
        }
    }
}

/// A line's distance from `y`, by its reach and its caret's bottom.
pub(super) fn distance(line: &Line, y: Pt100) -> Pt100 {
    (line.reach - y).max(y - line.bottom).max(0)
}

/// The stops `x` is nearest to on `line`.
pub(super) fn nearest(stops: &[Stop], x: Pt100) -> Option<&Stop> {
    stops.iter().min_by_key(|s| (s.x - x).abs())
}
