//! The image frames of a page, and where a point lands the caret.
//!
//! ```text
//! frames  := "CDM" 0x01 count:uv frame{count}
//! frame   := from:position to:position rect content_id:str width:pt height:pt crop:opt<crop>
//!            selected:bool
//! landing := "CDN" 0x01 at:position page:uv caret:rect
//! rect    := x:pt y:pt width:pt height:pt
//! ```

use super::image::{crop, read_crop};
use super::result::rect;
use super::{Reader, Writer};
use crate::editor::{ImageFrame, Landing};
use cdoc_crdt::DecodeError;
use cdoc_model::{ContentId, Length};

const FRAMES: &[u8; 4] = b"CDM\x01";
const LANDING: &[u8; 4] = b"CDN\x01";

/// The binary form of a page's image frames.
#[must_use]
pub fn encode_image_frames(frames: &[ImageFrame]) -> Vec<u8> {
    let mut w = Writer::new();
    w.raw(FRAMES);
    w.usize(frames.len());
    for f in frames {
        w.position(f.from);
        w.position(f.to);
        w.rect(f.rect);
        w.str(f.content_id.as_str());
        w.ivar(i64::from(f.width.0));
        w.ivar(i64::from(f.height.0));
        crop(&mut w, f.crop.as_ref());
        w.u8(u8::from(f.selected));
    }
    w.finish()
}

/// Reads [`encode_image_frames`]'s output.
pub fn decode_image_frames(bytes: &[u8]) -> Result<Vec<ImageFrame>, DecodeError> {
    let mut r = Reader::new(bytes);
    if r.take(4)? != FRAMES {
        return Err(DecodeError::BadMagic);
    }
    let n = r.usize()?;
    let mut out = Vec::new();
    for _ in 0..n {
        out.push(ImageFrame {
            from: r.position()?,
            to: r.position()?,
            rect: rect(&mut r)?,
            content_id: ContentId::new(r.str()?),
            width: Length(r.pt()?),
            height: Length(r.pt()?),
            crop: read_crop(&mut r)?,
            selected: r.u8()? != 0,
        });
    }
    r.finish()?;
    Ok(out)
}

/// The binary form of a landing.
#[must_use]
pub fn encode_landing(l: &Landing) -> Vec<u8> {
    let mut w = Writer::new();
    w.raw(LANDING);
    w.position(l.at);
    w.usize(l.page);
    w.rect(l.caret);
    w.finish()
}

/// Reads [`encode_landing`]'s output.
pub fn decode_landing(bytes: &[u8]) -> Result<Landing, DecodeError> {
    let mut r = Reader::new(bytes);
    if r.take(4)? != LANDING {
        return Err(DecodeError::BadMagic);
    }
    let landing = Landing {
        at: r.position()?,
        page: r.usize()?,
        caret: rect(&mut r)?,
    };
    r.finish()?;
    Ok(landing)
}
