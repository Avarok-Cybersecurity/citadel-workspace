//! A document holding one field id twice reads the first copy (the lower unit id) as the
//! field and the other as one hidden unit, through every path a replica is read by.

use cdoc_crdt::{from_model, hidden_fields, to_model, ClientId, Doc, HIDDEN};
use cdoc_model::{
    Block, Document, FieldId, FormField, FormFieldKind, Inline, InlineContent, RunProperties,
};

fn field() -> Inline {
    Inline::plain(InlineContent::FormField(FormField {
        id: FieldId::new("f"),
        name: None,
        field: FormFieldKind::Checkbox { checked: true },
    }))
}

#[test]
fn the_second_copy_of_a_field_id_reads_as_one_hidden_unit() {
    let mut d = Document::blank();
    let Block::Paragraph(p) = &mut d.sections[0].blocks[0] else {
        unreachable!("the blank document is one paragraph")
    };
    p.inlines = vec![field(), Inline::text("x", RunProperties::none()), field()];
    let doc = from_model(&d, ClientId(1)).unwrap();
    assert_eq!(hidden_fields(&doc).unwrap().len(), 1);
    let reloaded = Doc::decode_snapshot(&doc.encode_snapshot(), ClientId(2)).unwrap();
    for replica in [&doc, &reloaded] {
        let model = to_model(replica).unwrap();
        model.validate().expect("valid");
        let Block::Paragraph(p) = &model.sections[0].blocks[0] else {
            unreachable!("still one paragraph")
        };
        assert_eq!(p.inlines[0], field());
        let InlineContent::Text(run) = &p.inlines[1].content else {
            panic!("the hidden copy is text: {:?}", p.inlines[1]);
        };
        assert_eq!(run.text, format!("x{HIDDEN}"));
    }
}
