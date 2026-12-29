//! A page made of text files, the first thing that can be put at an address. Scripts are allowed:
//! where it runs, not what it may contain, keeps them from the workspace.

use super::{Checked, DeployKind, Deployment, Invalid, PlacedAnswer, PlacedFile, Placement};
use citadel_workspace_types::public_path::{PublicPath, ENTRY_FILE};
use citadel_workspace_types::publishing::{
    PublishContent, ReleaseSummary, MAX_PUBLISH_BYTES, MAX_PUBLISH_DESCRIPTION_CHARS,
    MAX_PUBLISH_FILES, MAX_PUBLISH_TITLE_CHARS,
};
use serde::{Deserialize, Serialize};
use sha3::{Digest, Sha3_256};

/// The files a page may hold, by ending, and what each is answered as.
const MEDIA_TYPES: [(&str, &str); 6] = [
    (".html", "text/html; charset=utf-8"),
    (".css", "text/css; charset=utf-8"),
    (".js", "text/javascript; charset=utf-8"),
    (".json", "application/json; charset=utf-8"),
    (".svg", "image/svg+xml; charset=utf-8"),
    (".txt", "text/plain; charset=utf-8"),
];

fn media_type(path: &str) -> Option<&'static str> {
    MEDIA_TYPES
        .iter()
        .find(|(ending, _)| path.ends_with(ending))
        .map(|(_, media_type)| *media_type)
}

/// A published version of a page, as the workspace keeps it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PageRelease {
    pub id: String,
    pub draft_hash: String,
    pub content: PublishContent,
    pub by: String,
    pub at: u64,
}

impl PageRelease {
    pub fn summary(&self) -> ReleaseSummary {
        ReleaseSummary {
            id: self.id.clone(),
            draft_hash: self.draft_hash.clone(),
            title: self.content.title.clone(),
            by: self.by.clone(),
            at: self.at,
        }
    }
}

/// Each part with its length first, so no two lists of parts hash alike.
fn hash_of<'a>(parts: impl IntoIterator<Item = &'a str>) -> String {
    let mut hasher = Sha3_256::new();
    for part in parts {
        hasher.update((part.len() as u64).to_be_bytes());
        hasher.update(part.as_bytes());
    }
    hex::encode(hasher.finalize())
}

/// The name of exactly this content (SHA3-256).
pub fn content_hash(content: &PublishContent) -> String {
    let files = content
        .files
        .iter()
        .flat_map(|f| [f.path.as_str(), f.text.as_str()]);
    hash_of(
        [content.title.as_str(), content.description.as_str()]
            .into_iter()
            .chain(files),
    )
}

fn invalid<T>(why: impl Into<String>) -> Result<T, Invalid> {
    Err(Invalid(why.into()))
}

/// One line of text, trimmed, at most `max` characters.
fn line(what: &str, text: &str, max: usize) -> Result<String, Invalid> {
    let text = text.trim();
    if text.chars().count() > max {
        return invalid(format!("The {what} may be at most {max} characters"));
    }
    if text.chars().any(char::is_control) {
        return invalid(format!("The {what} must be one line of plain text"));
    }
    Ok(text.to_string())
}

pub struct StaticPage;

#[async_trait::async_trait]
impl Deployment for StaticPage {
    type Source = PublishContent;
    type Release = PageRelease;
    const KIND: DeployKind = DeployKind::StaticPage;

    fn check(
        source: PublishContent,
        path: &PublicPath,
    ) -> Result<Checked<PublishContent>, Invalid> {
        let title = line("title", &source.title, MAX_PUBLISH_TITLE_CHARS)?;
        if title.is_empty() {
            return invalid("The page needs a title");
        }
        let description = line(
            "description",
            &source.description,
            MAX_PUBLISH_DESCRIPTION_CHARS,
        )?;
        let mut files = source.files;
        files.sort_by(|a, b| a.path.cmp(&b.path));
        if files.len() > MAX_PUBLISH_FILES {
            return invalid(format!("A page may have at most {MAX_PUBLISH_FILES} files"));
        }
        for file in &files {
            path.check_file(&file.path)
                .map_err(|why| Invalid(why.to_string()))?;
            if media_type(&file.path).is_none() {
                return invalid(format!(
                    "“{}” is not a kind of file a page can hold",
                    file.path
                ));
            }
        }
        if let Some(pair) = files.windows(2).find(|pair| pair[0].path == pair[1].path) {
            return invalid(format!("There are two files called “{}”", pair[0].path));
        }
        match files.iter().find(|file| file.path == ENTRY_FILE) {
            None => return invalid(format!("The page needs its {ENTRY_FILE}")),
            Some(entry) if entry.text.trim().is_empty() => return invalid("The page is empty"),
            Some(_) => (),
        }
        let bytes: usize = files.iter().map(|f| f.path.len() + f.text.len()).sum();
        if bytes > MAX_PUBLISH_BYTES {
            return invalid(format!(
                "The page is too large: {} KB, and at most {} KB fit",
                bytes.div_ceil(1024),
                MAX_PUBLISH_BYTES / 1024
            ));
        }
        Ok(Checked(PublishContent {
            title,
            description,
            files,
        }))
    }

    fn build(source: Checked<PublishContent>, by: &str, at: u64) -> PageRelease {
        let content = source.into_inner();
        let draft_hash = content_hash(&content);
        PageRelease {
            id: hash_of([draft_hash.as_str(), by, &at.to_string()]),
            draft_hash,
            content,
            by: by.to_string(),
            at,
        }
    }

    fn placement(release: &PageRelease, path: &PublicPath) -> Placement {
        let mut answers = Vec::new();
        let mut files = Vec::new();
        for (index, file) in release.content.files.iter().enumerate() {
            // The page's own address is its entry file's too.
            if file.path == ENTRY_FILE {
                answers.push(PlacedAnswer {
                    address: path.to_string(),
                    file: index,
                });
            }
            answers.push(PlacedAnswer {
                address: path.of_file(&file.path),
                file: index,
            });
            files.push(PlacedFile {
                media_type: media_type(&file.path).expect("a checked file has a media type"),
                text: file.text.clone(),
            });
        }
        Placement {
            kind: Self::KIND,
            release_id: release.id.clone(),
            title: release.content.title.clone(),
            description: release.content.description.clone(),
            files,
            answers,
        }
    }
}
