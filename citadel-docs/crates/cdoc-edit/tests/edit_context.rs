//! What a context menu reads: the link around the caret, the image at the selection, the
//! caret's table cell; the table frames a page reports for resizing; editing a link in place
//! and giving an image alternative text. Each round-trips its wire record.

mod common;

use cdoc_edit::wire::{decode_context, decode_frames, encode_context, encode_frames};
use cdoc_edit::{Command, Editor, Selection};
use cdoc_model::{Block, InlineContent, Length};
use common::tables::{in_cell, with_table};
use common::{caret, check, editor, gap, paragraphs, select, text};

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR\0\0\0\x10\0\0\0\x08\x08\x06\0\0\0\0\0\0\0";

fn context(e: &Editor<'_>) -> cdoc_edit::EditContext {
    let c = e.context().unwrap();
    assert_eq!(
        decode_context(&encode_context(&c)).unwrap(),
        c,
        "the record round-trips"
    );
    c
}

#[test]
fn a_link_is_reported_around_the_caret_and_edited_in_place() {
    let mut e = editor(&paragraphs(&["see the docs here"]), 1);
    let (a, b) = (gap(&e, 0, 8), gap(&e, 0, 12));
    select(&mut e, a, b);
    e.apply(Command::InsertLink("https://a.example/".into()))
        .unwrap();
    caret(&mut e, a + 2);
    assert_eq!(context(&e).link.as_deref(), Some("https://a.example/"));
    e.apply(Command::InsertLink("https://b.example/".into()))
        .unwrap();
    check(&e);
    assert_eq!(text(&e, 0), "see the docs here", "no text inserted");
    assert_eq!(context(&e).link.as_deref(), Some("https://b.example/"));
    caret(&mut e, a - 2);
    assert_eq!(context(&e).link, None);
}

fn with_image() -> (Editor<'static>, usize) {
    let mut e = editor(&paragraphs(&["ab"]), 1);
    let id = e.add_image(PNG.to_vec(), 1 << 20).unwrap().content_id;
    let g = gap(&e, 0, 1);
    caret(&mut e, g);
    let size = Some((Length(7200), Length(3600)));
    e.apply(Command::InsertImage {
        content_id: id,
        size,
    })
    .unwrap();
    (e, g)
}

#[test]
fn an_image_beside_the_caret_is_reported_and_selected_only_when_selected() {
    let (mut e, g) = with_image();
    let beside = context(&e).image.expect("the image before the caret");
    assert!(!beside.selected);
    assert_eq!(
        (beside.width, beside.height, beside.alt),
        (Length(7200), Length(3600), None)
    );
    e.apply(Command::SetSelection(Selection {
        anchor: beside.from,
        head: beside.to,
    }))
    .unwrap();
    assert!(context(&e).image.expect("selected").selected);
    select(&mut e, g - 1, g + 1);
    assert_eq!(context(&e).image, None, "a wider selection is not an image");
}

#[test]
fn alternative_text_replaces_the_image_keeping_its_link() {
    let (mut e, g) = with_image();
    select(&mut e, g - 1, g + 2);
    e.apply(Command::InsertLink("https://a.example/".into()))
        .unwrap();
    select(&mut e, g, g + 1);
    let refused = {
        caret(&mut e, g);
        e.apply(Command::SetImageAlt("x".into()))
    };
    assert!(refused.is_err(), "a caret holds no image");
    select(&mut e, g, g + 1);
    e.apply(Command::SetImageAlt("A red square".into()))
        .unwrap();
    check(&e);
    let c = context(&e);
    let image = c.image.expect("still selected");
    assert!(image.selected);
    assert_eq!(image.alt.as_deref(), Some("A red square"));
    assert_eq!(
        c.link.as_deref(),
        Some("https://a.example/"),
        "the link stays on it"
    );
    e.apply(Command::SetImageAlt("  ".into())).unwrap();
    assert_eq!(
        context(&e).image.expect("selected").alt,
        None,
        "blank removes it"
    );
    e.undo().unwrap();
    assert_eq!(
        context(&e).image.expect("selected").alt.as_deref(),
        Some("A red square")
    );
    let Block::Paragraph(p) = &e.model().sections[0].blocks[0] else {
        panic!("a paragraph")
    };
    assert_eq!(
        p.inlines
            .iter()
            .filter(|i| matches!(i.content, InlineContent::Image(_)))
            .count(),
        1
    );
}

#[test]
fn the_caret_cell_is_reported_with_its_table() {
    let mut e = with_table();
    e.apply(Command::SetSelection(Selection::caret(in_cell(
        &e, 0, 1, 2,
    ))))
    .unwrap();
    let t = context(&e).table.expect("in a table");
    assert_eq!(
        (t.cell.row, t.cell.col, t.cell.row_span, t.cell.col_span),
        (1, 2, 1, 1)
    );
    assert_eq!((t.rows, t.cols, t.can_merge), (2, 3, false));
    assert_eq!(t.sizes.column_widths.len(), 3);
    let s = Selection {
        anchor: in_cell(&e, 0, 0, 0),
        head: in_cell(&e, 0, 1, 1),
    };
    e.apply(Command::SetSelection(s)).unwrap();
    assert!(context(&e).table.expect("in a table").can_merge);
    let after = gap(&e, 1, 0);
    caret(&mut e, after);
    assert_eq!(context(&e).table, None);
}

#[test]
fn a_page_reports_each_tables_frame_and_its_position_resizes_it() {
    let mut e = with_table();
    let frames = e.table_frames(0).unwrap();
    assert_eq!(decode_frames(&encode_frames(&frames)).unwrap(), frames);
    let [frame] = &frames[..] else {
        panic!("one table: {frames:?}")
    };
    assert_eq!(frame.cells.len(), 6);
    let (first, second) = (frame.cells[0], frame.cells[1]);
    assert_eq!((first.0.row, first.0.col, second.0.col), (0, 0, 1));
    assert_eq!(second.1.x, first.1.x + first.1.width, "columns abut");
    let widths = vec![Length(2000), Length(5000), Length(6000)];
    let at = frame.sizes.at;
    e.apply(Command::SetColumnWidths {
        at,
        widths: widths.clone(),
    })
    .unwrap();
    let again = e.table_frames(0).unwrap();
    assert_eq!(again[0].sizes.column_widths, widths);
    assert_eq!(again[0].cells[0].1.width, 2000, "laid out at the new width");
    assert!(e.table_frames(1).is_err(), "no second page");
}
