//! The image records at the boundary: a page's image frames, a landing, and the context's
//! image with its crop, each round-tripping and refusing a cut or padded record; and the image
//! commands' opcodes.

mod common;

use cdoc_edit::wire::{
    decode_context, decode_image_frames, decode_landing, decode_request, encode_context,
    encode_image_frames, encode_landing, encode_request, Request,
};
use cdoc_edit::{Command, Selection};
use cdoc_model::{ImageCrop, Length};
use common::images::png;
use common::{caret, editor, gap, paragraphs};

fn refuses_cuts<T: std::fmt::Debug>(
    bytes: &[u8],
    decode: impl Fn(&[u8]) -> Result<T, cdoc_crdt::DecodeError>,
) {
    for k in 0..bytes.len() {
        assert!(decode(&bytes[..k]).is_err(), "cut at {k}");
    }
    assert!(decode(&[bytes, &[0]].concat()).is_err(), "padded");
}

#[test]
fn frames_landings_and_a_cropped_images_context_round_trip() {
    let mut e = editor(&paragraphs(&["ab", "cd"]), 1);
    let g = gap(&e, 0, 1);
    caret(&mut e, g);
    let id = e.add_image(png(64, 48), 1 << 20).unwrap().content_id;
    e.apply(Command::InsertImage {
        content_id: id,
        size: None,
    })
    .unwrap();
    let f = e.image_frames(0).unwrap().pop().unwrap();
    e.apply(Command::SetSelection(Selection {
        anchor: f.from,
        head: f.to,
    }))
    .unwrap();
    let crop = ImageCrop {
        left: 1,
        top: 99_000,
        right: 7,
        bottom: 0,
    };
    e.apply(Command::SetImageCrop(Some(crop))).unwrap();
    let frames = e.image_frames(0).unwrap();
    assert_eq!(frames[0].crop, Some(crop));
    let bytes = encode_image_frames(&frames);
    assert_eq!(&bytes[..4], b"CDM\x01");
    assert_eq!(decode_image_frames(&bytes).unwrap(), frames);
    refuses_cuts(&bytes, decode_image_frames);
    let landing = e.landing(0, f.rect.x + f.rect.width, f.rect.y).unwrap();
    assert_eq!(landing.at, frames[0].to);
    let bytes = encode_landing(&landing);
    assert_eq!(decode_landing(&bytes).unwrap(), landing);
    refuses_cuts(&bytes, decode_landing);
    let context = e.context().unwrap();
    assert_eq!(context.image.as_ref().map(|i| i.crop), Some(Some(crop)));
    let bytes = encode_context(&context);
    assert_eq!(&bytes[..4], b"CDX\x02");
    assert_eq!(decode_context(&bytes).unwrap(), context);
    refuses_cuts(&bytes, decode_context);
}

#[test]
fn the_image_commands_have_their_opcodes() {
    let e = editor(&paragraphs(&["ab"]), 1);
    let (a, b) = (common::at(&e, 2), common::at(&e, 3));
    for (command, op) in [
        (
            Command::SetImageSize {
                width: Length(5),
                height: Length(70_000),
            },
            0x28,
        ),
        (Command::SetImageCrop(None), 0x29),
        (
            Command::SetImageCrop(Some(ImageCrop {
                left: 3,
                top: 4,
                right: 5,
                bottom: 6,
            })),
            0x29,
        ),
        (Command::MoveImage { from: a, to: b }, 0x2A),
    ] {
        let req = Request::Command(command);
        let bytes = encode_request(&req);
        assert_eq!(bytes[0], op);
        assert_eq!(decode_request(&bytes).unwrap(), req);
    }
}
