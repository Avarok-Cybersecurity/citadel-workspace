//! An image takes its height in the flow and on the caret's map: a point anywhere over it or
//! beside it on its line lands on its line (before it on its left half, after it on its right),
//! never on the line above whose caret happens to be nearer; the text after it lays out below
//! it; and an image taller than the page is inserted at the page's height, not past its edge.

mod common;

use cdoc_edit::{Command, Direction, Editor, Granularity, ImageFrame};
use common::images::png;
use common::{caret, check, editor, gap, paragraphs};
use proptest::prelude::*;

/// "Hello world", then a paragraph holding only an image `w` × `h` pixels, then "after".
fn with_image(w: u32, h: u32) -> (Editor<'static>, usize, ImageFrame) {
    let mut e = editor(&paragraphs(&["Hello world", "", "after"]), 1);
    let g = gap(&e, 1, 0);
    caret(&mut e, g);
    let id = e.add_image(png(w, h), 1 << 24).unwrap().content_id;
    e.apply(Command::InsertImage {
        content_id: id,
        size: None,
    })
    .unwrap();
    check(&e);
    let frames: Vec<(usize, ImageFrame)> = (0..e.page_count())
        .flat_map(|p| e.image_frames(p).unwrap().into_iter().map(move |f| (p, f)))
        .collect();
    assert_eq!(frames.len(), 1, "{frames:?}");
    let (page, frame) = frames[0].clone();
    (e, page, frame)
}

fn index(e: &Editor<'_>, p: cdoc_edit::Position) -> usize {
    p.index(e.doc()).unwrap()
}

#[test]
fn a_point_over_an_image_lands_beside_it() {
    let (e, _, f) = with_image(400, 300);
    let r = f.rect;
    let (from, to) = (index(&e, f.from), index(&e, f.to));
    for y in [
        r.y + 1,
        r.y + r.height / 4,
        r.y + r.height / 2,
        r.y + r.height - 1,
    ] {
        let left = e.hit_test(0, r.x + r.width / 4, y).unwrap();
        let right = e.hit_test(0, r.x + 3 * r.width / 4, y).unwrap();
        assert_eq!((index(&e, left), index(&e, right)), (from, to), "at y {y}");
    }
    let beside = e.hit_test(0, r.x + r.width + 2000, r.y + 10).unwrap();
    assert_eq!(index(&e, beside), to, "beside the image's top, on its line");
    let above = e.hit_test(0, r.x + 10, r.y - 3000).unwrap();
    assert!(index(&e, above) < from, "well above it is the line above");
}

#[test]
fn the_text_after_an_image_lays_out_below_it_and_the_caret_reaches_it() {
    let (mut e, _, f) = with_image(400, 300);
    let bottom = f.rect.y + f.rect.height;
    let (_, hello) = e.caret_rect(common::at(&e, gap(&e, 0, 11))).unwrap();
    assert!(
        hello.y + hello.height <= f.rect.y,
        "the image is below the line above it"
    );
    let (_, after) = e.caret_rect(e.selection().head).unwrap();
    assert!(
        after.y + after.height >= bottom,
        "the caret after the image is on its baseline"
    );
    let below = e
        .move_caret(Granularity::Line, Direction::Forward, false)
        .unwrap();
    let (_, next) = e.caret_rect(below.head).unwrap();
    assert!(
        next.y >= bottom,
        "one Down reaches the line below the image ({next:?})"
    );
    let click = e.hit_test(0, f.rect.x + 10, bottom + 1500).unwrap();
    let (_, clicked) = e.caret_rect(click).unwrap();
    assert_eq!(
        clicked.y, next.y,
        "a click under the image is on the next line"
    );
    e.apply(Command::SplitParagraph).unwrap();
    e.apply(Command::InsertText("typed".into())).unwrap();
    let (_, typed) = e.caret_rect(e.selection().head).unwrap();
    assert!(typed.y >= bottom, "typed text after it is set below it");
}

#[test]
fn a_picture_taller_than_the_page_is_inserted_at_the_pages_height() {
    let (e, _, f) = with_image(1170, 2532);
    let page = &e.model().sections[0].properties.page;
    let body = page.size.height.0 - page.margins.top.0 - page.margins.bottom.0;
    assert_eq!(f.height.0, body, "as tall as the space between the margins");
    let aspect = 1170 * i64::from(body) / 2532;
    assert!(
        (i64::from(f.width.0) - aspect).abs() <= 1,
        "keeping its aspect"
    );
    let (p, caret) = e.caret_rect(e.selection().head).unwrap();
    let (_, height) = e.page_size(p).unwrap();
    assert!(
        caret.y + caret.height <= height,
        "the caret after it is on its page"
    );
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(24))]
    /// Any point inside any image's box lands on one side of that image.
    #[test]
    fn every_point_over_an_image_is_beside_it(
        w in 20u32..900, h in 20u32..900, fx in 0i32..=100, fy in 0i32..=100,
    ) {
        let (e, page, f) = with_image(w, h);
        let (x, y) = (f.rect.x + f.rect.width * fx / 100, f.rect.y + f.rect.height * fy / 100);
        let hit = index(&e, e.hit_test(page, x, y).unwrap());
        prop_assert!(hit == index(&e, f.from) || hit == index(&e, f.to), "({x}, {y}) -> {hit} for {f:?}");
    }
}
