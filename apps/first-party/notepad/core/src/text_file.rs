//! A text file's bytes as the text a person sees, and back. A field knows one line end, `\n`; the
//! file keeps its own, and its byte order mark, so saving changes what was typed and nothing else.

const MARK: &[u8] = b"\xef\xbb\xbf";

/// Why a file is shown and cannot be written in.
pub const NOT_TEXT: &str = "This file is not UTF-8 text, so Notepad only shows it.";

/// How a file writes text.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Form {
    mark: bool,
    crlf: bool,
}

impl Form {
    /// The bytes of `text`, whose lines end with `\n`.
    pub fn write(self, text: &str) -> Vec<u8> {
        let mut bytes = if self.mark { MARK.to_vec() } else { Vec::new() };
        if self.crlf {
            bytes.extend_from_slice(text.replace('\n', "\r\n").as_bytes());
        } else {
            bytes.extend_from_slice(text.as_bytes());
        }
        bytes
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TextFile {
    pub text: String,
    pub form: Form,
    /// Why it cannot be written in.
    pub problem: Option<&'static str>,
}

impl TextFile {
    pub fn read(bytes: &[u8]) -> TextFile {
        let mark = bytes.starts_with(MARK);
        let body = if mark { &bytes[MARK.len()..] } else { bytes };
        let whole = String::from_utf8_lossy(body);
        let is_text = matches!(whole, std::borrow::Cow::Borrowed(_)) && !whole.contains('\0');
        let dos = whole.matches("\r\n").count();
        let crlf = dos * 2 > whole.matches('\n').count();
        TextFile {
            text: whole.replace("\r\n", "\n").replace('\r', "\n"),
            form: Form { mark, crlf },
            problem: (!is_text).then_some(NOT_TEXT),
        }
    }
}
