//! A picture's crop: written as `a:srcRect` in the model's own unit, read back exactly; a
//! negative edge (Word's padding) and a crop that leaves nothing are reported, never kept.

mod common;

use cdoc_model::test_support::fixtures::kitchen_sink;
use cdoc_model::{Block, ImageCrop, InlineContent, InlineImage};

const CROP: ImageCrop = ImageCrop {
    left: 1_250,
    top: 20_000,
    right: 0,
    bottom: 33_333,
};

fn image_mut(doc: &mut cdoc_model::Document) -> &mut InlineImage {
    doc.sections
        .iter_mut()
        .flat_map(|s| s.blocks.iter_mut())
        .filter_map(|b| match b {
            Block::Paragraph(p) => Some(p),
            Block::Table(_) => None,
        })
        .flat_map(|p| p.inlines.iter_mut())
        .find_map(|i| match &mut i.content {
            InlineContent::Image(img) => Some(img),
            _ => None,
        })
        .expect("the kitchen sink holds an image")
}

fn cropped() -> cdoc_model::Document {
    let mut doc = kitchen_sink();
    image_mut(&mut doc).crop = Some(CROP);
    doc
}

/// The package with `document.xml`'s text passed through `edit`.
fn edited(bytes: &[u8], edit: impl Fn(&str) -> String) -> Vec<u8> {
    let parts = common::parts(bytes);
    let owned: Vec<(String, Vec<u8>)> = parts
        .into_iter()
        .map(|(n, b)| {
            let b = if n == "word/document.xml" {
                edit(std::str::from_utf8(&b).expect("utf-8")).into_bytes()
            } else {
                b
            };
            (n, b)
        })
        .collect();
    let refs: Vec<(&str, &[u8])> = owned.iter().map(|(n, b)| (n.as_str(), &b[..])).collect();
    common::package_bytes(&refs)
}

#[test]
fn a_crop_is_written_as_src_rect_and_read_back_exactly() {
    let doc = cropped();
    let (bytes, written) = common::write(&doc);
    assert!(written.is_lossless(), "{written:?}");
    let xml = common::part_text(&bytes, "word/document.xml");
    assert!(
        xml.contains(r#"<a:srcRect l="1250" t="20000" r="0" b="33333"/>"#),
        "{xml}"
    );
    let (back, read) = common::read(&bytes);
    assert_eq!(back, doc);
    assert!(read.losses.is_empty(), "{:?}", read.losses);
}

#[test]
fn no_crop_writes_no_src_rect() {
    let (bytes, _) = common::write(&kitchen_sink());
    assert!(!common::part_text(&bytes, "word/document.xml").contains("srcRect"));
}

#[test]
fn padding_and_a_crop_to_nothing_are_reported_and_dropped() {
    let (bytes, _) = common::write(&cropped());
    for (from, to) in [
        (r#"l="1250""#, r#"l="-500""#),
        (r#"b="33333""#, r#"b="80000""#),
        (r#"t="20000""#, r#"t="twenty""#),
    ] {
        let (back, read) = common::read(&edited(&bytes, |x| x.replace(from, to)));
        let mut back = back;
        assert_eq!(image_mut(&mut back).crop, None, "{to}");
        assert_eq!(read.losses.len(), 1, "{to}: {:?}", read.losses);
    }
}
