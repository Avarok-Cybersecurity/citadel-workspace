use crate::text_file::{TextFile, NOT_TEXT};

fn back(bytes: &[u8]) -> Vec<u8> {
    let file = TextFile::read(bytes);
    assert_eq!(file.problem, None, "{bytes:?}");
    file.form.write(&file.text)
}

#[test]
fn a_file_nobody_changed_is_written_as_the_bytes_it_was() {
    for bytes in [
        &b""[..],
        b"one line",
        b"unix\nlines\n",
        b"dos\r\nlines\r\n",
        b"\xef\xbb\xbfmarked\r\n",
        "é 漢字 \u{1f600}\n".as_bytes(),
    ] {
        assert_eq!(back(bytes), bytes);
    }
}

#[test]
fn a_person_sees_plain_lines_whatever_ends_them() {
    let file = TextFile::read(b"\xef\xbb\xbfa\r\nb\r\n");
    assert_eq!(file.text, "a\nb\n");
    assert_eq!(file.form.write("a\nb\nc"), b"\xef\xbb\xbfa\r\nb\r\nc");
}

#[test]
fn a_file_of_both_line_ends_keeps_the_one_most_of_its_lines_have() {
    assert_eq!(
        TextFile::read(b"a\r\nb\r\nc\n").form.write("x\ny"),
        b"x\r\ny"
    );
    assert_eq!(TextFile::read(b"a\nb\nc\r\n").form.write("x\ny"), b"x\ny");
}

#[test]
fn a_file_that_is_not_text_is_shown_and_never_written() {
    for bytes in [&b"caf\xe9"[..], b"PK\x03\x04\x00\x00", b"a\x00b"] {
        let file = TextFile::read(bytes);
        assert_eq!(file.problem, Some(NOT_TEXT), "{bytes:?}");
    }
}
