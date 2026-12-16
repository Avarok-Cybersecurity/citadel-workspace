//! Changing an image through the document: its size, its crop and its place, each one
//! transaction (one undo step) that a peer receives as an update and converges on, the image
//! selected afterwards; a crop keeps the image's scale and draws the whole picture clipped to
//! the image's box.

mod common;

use cdoc_edit::{Command, EditError, Editor, ImageFrame, Selection};
use cdoc_layout::Draw;
use cdoc_model::{ImageCrop, Length};
use common::images::png;
use common::{caret, check, editor, gap, paragraphs, peer, ROOM};

/// "ab|cd" with an image `w` × `h` pixels at the bar, the image selected; and a peer.
fn setup() -> (Editor<'static>, Editor<'static>, ImageFrame) {
    let mut e = editor(&paragraphs(&["abcd", "tail"]), 1);
    let g = gap(&e, 0, 2);
    caret(&mut e, g);
    let id = e.add_image(png(400, 300), 1 << 20).unwrap().content_id;
    e.apply(Command::InsertImage {
        content_id: id,
        size: None,
    })
    .unwrap();
    let f = frame(&e);
    e.apply(Command::SetSelection(Selection {
        anchor: f.from,
        head: f.to,
    }))
    .unwrap();
    let (p, f) = (peer(&e, 2), frame(&e));
    (e, p, f)
}

fn frame(e: &Editor<'_>) -> ImageFrame {
    e.image_frames(0)
        .unwrap()
        .pop()
        .expect("an image on page 0")
}

/// Applies `command` on `e` and hands its update to `p`.
fn both(e: &mut Editor<'_>, p: &mut Editor<'_>, command: Command) {
    let applied = e.apply(command).unwrap();
    p.apply_remote(&applied.update, ROOM).unwrap();
    check(e);
    assert_eq!(e.model(), p.model(), "the peer converged");
}

#[test]
fn a_new_size_is_one_undo_step_that_reaches_the_peer() {
    let (mut e, mut p, before) = setup();
    assert!(before.selected);
    let (width, height) = (Length(12_000), Length(4_000));
    both(&mut e, &mut p, Command::SetImageSize { width, height });
    let after = frame(&e);
    assert!(after.selected, "the resized image stays selected");
    assert_eq!((after.width, after.height), (width, height));
    assert_eq!((after.rect.width, after.rect.height), (12_000, 4_000));
    assert_eq!(frame(&p).width, width);
    e.undo().unwrap();
    let undone = frame(&e);
    assert_eq!((undone.width, undone.height), (before.width, before.height));
    assert!(matches!(
        e.apply(Command::SetImageSize {
            width: Length(0),
            height
        }),
        Err(EditError::InvalidArgument(_))
    ));
    let g = gap(&e, 1, 0);
    caret(&mut e, g);
    assert!(matches!(
        e.apply(Command::SetImageSize { width, height }),
        Err(EditError::NotApplicable(_))
    ));
}

#[test]
fn a_crop_keeps_the_scale_and_clips_the_whole_picture_to_the_box() {
    let (mut e, mut p, before) = setup();
    let crop = ImageCrop {
        left: 25_000,
        top: 0,
        right: 0,
        bottom: 50_000,
    };
    both(&mut e, &mut p, Command::SetImageCrop(Some(crop)));
    let f = frame(&e);
    assert_eq!(f.crop, Some(crop));
    assert_eq!(
        f.width.0,
        before.width.0 * 3 / 4,
        "three quarters of the width shown"
    );
    assert_eq!(f.height.0, before.height.0 / 2, "half the height shown");
    let draws: Vec<_> = e.layout().pages[0]
        .draws
        .iter()
        .filter_map(|d| match d {
            Draw::Image { rect, clip, .. } => Some((*rect, *clip)),
            _ => None,
        })
        .collect();
    let [(whole, Some(clip))] = draws[..] else {
        panic!("one clipped image: {draws:?}");
    };
    assert_eq!(clip, f.rect, "clipped to the box it is shown in");
    assert_eq!(
        (whole.width, whole.height),
        (before.width.0, before.height.0)
    );
    assert_eq!(
        whole.x,
        clip.x - before.width.0 / 4,
        "its left quarter outside the box"
    );
    assert_eq!(whole.y, clip.y);
    both(&mut e, &mut p, Command::SetImageCrop(None));
    let back = frame(&e);
    assert_eq!(
        (back.width, back.height, back.crop),
        (before.width, before.height, None)
    );
    let nothing = ImageCrop {
        left: 60_000,
        right: 40_000,
        ..ImageCrop::default()
    };
    assert!(matches!(
        e.apply(Command::SetImageCrop(Some(nothing))),
        Err(EditError::InvalidArgument(_))
    ));
}

#[test]
fn a_cropped_image_paints_inside_a_clip() {
    use cdoc_paint::Op;
    let (mut e, _, _) = setup();
    let crop = ImageCrop {
        left: 10_000,
        ..ImageCrop::default()
    };
    e.apply(Command::SetImageCrop(Some(crop))).unwrap();
    let list = cdoc_paint::lower(e.layout(), common::fonts(), &[0]).unwrap();
    let ops = &list.pages[0].ops;
    let at = ops
        .iter()
        .position(|o| matches!(o, Op::Image { .. }))
        .unwrap();
    assert!(matches!(ops[at - 1], Op::ClipPush(_)), "{:?}", ops[at - 1]);
    assert!(matches!(ops[at + 1], Op::ClipPop));
}

#[test]
fn moving_an_image_is_one_undo_step_that_reaches_the_peer() {
    let (mut e, mut p, f) = setup();
    let to = e.selection().head;
    let end = common::at(&e, gap(&e, 1, 4));
    both(
        &mut e,
        &mut p,
        Command::MoveImage {
            from: f.from,
            to: end,
        },
    );
    assert_eq!(common::text(&e, 0), "abcd");
    assert_eq!(common::text(&e, 1), "tail\u{fffc}");
    let moved = frame(&e);
    assert!(moved.selected, "selected where it landed");
    assert!(moved.rect.y > f.rect.y, "on the next paragraph's line");
    e.undo().unwrap();
    assert_eq!(common::text(&e, 0), "ab\u{fffc}cd");
    assert_eq!(common::text(&e, 1), "tail");
    let still = e.apply(Command::MoveImage { from: f.from, to }).unwrap();
    assert!(
        still.update.is_empty(),
        "to just after itself: nothing moves"
    );
    let not_an_image = common::at(&e, gap(&e, 0, 0));
    assert!(matches!(
        e.apply(Command::MoveImage {
            from: not_an_image,
            to: end
        }),
        Err(EditError::NotApplicable(_))
    ));
}
