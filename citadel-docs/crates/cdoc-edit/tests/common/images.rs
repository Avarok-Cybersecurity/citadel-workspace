//! Image commands for the generated sequences: a size, a crop or none, and a move of the
//! document's first image (or of whatever is at the caret, which refuses).

use cdoc_edit::{Command, Editor};
use cdoc_model::{ImageCrop, Length};

/// A PNG signature and an `IHDR` of `width` × `height` (the header is all the editor reads).
pub fn png(width: u32, height: u32) -> Vec<u8> {
    let mut b = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
    b.extend(width.to_be_bytes());
    b.extend(height.to_be_bytes());
    b.extend([8, 6, 0, 0, 0, 0, 0, 0, 0]);
    b
}

/// Command `c` of 42..=44.
pub fn command(e: &Editor<'_>, c: u8, a: u16, b: u16) -> Command {
    match c {
        42 => Command::SetImageSize {
            width: Length(100 + i32::from(a % 20_000)),
            height: Length(100 + i32::from(b % 20_000)),
        },
        43 => Command::SetImageCrop((!a.is_multiple_of(3)).then(|| ImageCrop {
            left: u32::from(a) % 40_000,
            top: u32::from(b) % 40_000,
            right: 1_000,
            bottom: 0,
        })),
        44 => {
            let first = (0..e.page_count())
                .find_map(|p| e.image_frames(p).ok()?.into_iter().next())
                .map_or(e.selection().head, |f| f.from);
            let len = e.doc().len().max(1);
            let to = super::at(e, 1 + usize::from(b) % len);
            Command::MoveImage { from: first, to }
        }
        _ => unreachable!("command {c} is not an image command"),
    }
}
