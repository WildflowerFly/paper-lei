use markdown_studio::documents::authorization::{AuthorizationRegistry, IpcError, OpenDocument};
use serde::Serialize;
use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Emitter, EventTarget, Manager};

pub struct IncomingDocuments(Mutex<Vec<PathBuf>>);

#[derive(Default, Serialize)]
pub struct IncomingDocumentsResult {
    documents: Vec<OpenDocument>,
    errors: Vec<IpcError>,
}

#[derive(Serialize)]
struct DragPreview<'path> {
    name: std::borrow::Cow<'path, str>,
    count: usize,
}

fn drag_preview(paths: &[PathBuf]) -> Option<DragPreview<'_>> {
    let mut names = paths
        .iter()
        .filter(|path| is_markdown(path))
        .filter_map(|path| path.file_name());
    Some(DragPreview {
        name: names.next()?.to_string_lossy(),
        count: 1 + names.count(),
    })
}

pub fn show_drag_preview(app: &AppHandle, paths: &[PathBuf]) {
    let _ = app.emit_to(
        EventTarget::webview("main"),
        "document-drag-preview",
        &drag_preview(paths),
    );
}

pub fn open_dropped_documents(app: &AppHandle, paths: &[PathBuf]) {
    show_drag_preview(app, &[]);
    if app.state::<IncomingDocuments>().queue_drop(paths) {
        let _ = app.emit_to(EventTarget::webview("main"), "incoming-documents", ());
    }
}

impl IncomingDocuments {
    pub fn new(arguments: impl IntoIterator<Item = OsString>) -> Self {
        let mut paths = Vec::new();
        let mut after_separator = false;
        for argument in arguments {
            if !after_separator && argument == "--" {
                after_separator = true;
                continue;
            }
            if !after_separator && argument.as_encoded_bytes().starts_with(b"-") {
                continue;
            }
            let path = PathBuf::from(argument);
            if is_markdown(&path) {
                paths.push(path);
            }
        }
        Self(Mutex::new(paths))
    }

    pub fn queue_drop(&self, paths: &[PathBuf]) -> bool {
        let Ok(mut pending) = self.0.lock() else {
            return false;
        };
        let previous_count = pending.len();
        pending.extend(paths.iter().filter(|path| is_markdown(path)).cloned());
        pending.len() != previous_count
    }

    pub fn open_pending(
        &self,
        registry: &Mutex<AuthorizationRegistry>,
    ) -> Result<IncomingDocumentsResult, IpcError> {
        let paths = std::mem::take(
            &mut *self
                .0
                .lock()
                .map_err(|_| IpcError::internal("无法读取待打开文件"))?,
        );
        let mut result = IncomingDocumentsResult::default();
        if paths.is_empty() {
            return Ok(result);
        }
        let mut registry = registry
            .lock()
            .map_err(|_| IpcError::internal("无法打开文档"))?;
        for path in paths {
            match registry.open_selected_document(&path) {
                Ok(document) => result.documents.push(document),
                Err(error) => result.errors.push(error),
            }
        }
        Ok(result)
    }
}

fn is_markdown(path: &Path) -> bool {
    path.extension().is_some_and(|extension| {
        extension.eq_ignore_ascii_case("md") || extension.eq_ignore_ascii_case("markdown")
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use markdown_studio::documents::authorization::ErrorCode;
    use std::fs;

    #[test]
    fn opens_nothing_without_markdown_launch_arguments() {
        let launch = IncomingDocuments::new(["--example.md", "document.txt"].map(OsString::from));
        let result = launch.open_pending(&Mutex::default()).unwrap();

        assert!(result.documents.is_empty());
        assert!(result.errors.is_empty());
    }

    #[test]
    fn drag_preview_counts_markdown_files_and_shows_only_the_first_basename() {
        let paths = ["readme.txt", "notes/项目.MD", "notes/brief.markdown"].map(PathBuf::from);
        let preview = drag_preview(&paths).unwrap();
        assert_eq!(preview.name, "项目.MD");
        assert_eq!(preview.count, 2);
        assert!(drag_preview(&paths[..1]).is_none());
    }

    #[test]
    fn opens_selected_markdown_once_and_reports_missing_files_without_blocking_valid_ones() {
        let directory = tempfile::tempdir().unwrap();
        let history = directory.path().join("history.json");
        let markdown = directory.path().join("项目 笔记.MARKDOWN");
        let missing = directory.path().join("不存在.md");
        fs::write(&markdown, "# 启动文档\n").unwrap();
        let launch = IncomingDocuments::new([missing.into_os_string(), markdown.into_os_string()]);
        let registry = Mutex::new(AuthorizationRegistry::with_document_history(
            history.clone(),
        ));

        let result = launch.open_pending(&registry).unwrap();
        assert_eq!(result.documents.len(), 1);
        assert_eq!(result.documents[0].text, "# 启动文档\n");
        assert_eq!(result.errors.len(), 1);
        assert_eq!(result.errors[0].code, ErrorCode::NotFound);
        assert!(history.is_file());

        let drained = launch.open_pending(&registry).unwrap();
        assert!(drained.documents.is_empty());
        assert!(drained.errors.is_empty());
    }

    #[test]
    fn opens_markdown_drops_after_startup_and_ignores_other_extensions() {
        let directory = tempfile::tempdir().unwrap();
        let markdown = directory.path().join("拖入 文档.MD");
        let other = directory.path().join("other.txt");
        let missing = directory.path().join("missing.markdown");
        fs::write(&markdown, "# 拖入文档\n").unwrap();
        fs::write(&other, "ignored").unwrap();
        let incoming = IncomingDocuments::new([]);
        let registry = Mutex::default();
        let startup = incoming.open_pending(&registry).unwrap();
        assert!(startup.documents.is_empty());
        assert!(!incoming.queue_drop(std::slice::from_ref(&other)));
        assert!(incoming.queue_drop(&[other, missing, markdown]));

        let result = incoming.open_pending(&registry).unwrap();
        assert_eq!(result.documents.len(), 1);
        assert_eq!(result.documents[0].text, "# 拖入文档\n");
        assert_eq!(result.errors.len(), 1);
        assert_eq!(result.errors[0].code, ErrorCode::NotFound);
        let drained = incoming.open_pending(&registry).unwrap();
        assert!(drained.documents.is_empty());
    }
}
