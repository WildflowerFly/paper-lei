use markdown_studio::documents::authorization::{AuthorizationRegistry, IpcError, OpenDocument};
use serde::Serialize;
use std::{ffi::OsString, path::PathBuf, sync::Mutex};

pub struct LaunchDocuments(Mutex<Vec<PathBuf>>);

#[derive(Default, Serialize)]
pub struct LaunchResult {
    documents: Vec<OpenDocument>,
    errors: Vec<IpcError>,
}

impl LaunchDocuments {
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
            if path.extension().is_some_and(|extension| {
                extension.eq_ignore_ascii_case("md") || extension.eq_ignore_ascii_case("markdown")
            }) {
                paths.push(path);
            }
        }
        Self(Mutex::new(paths))
    }

    pub fn open_pending(
        &self,
        registry: &Mutex<AuthorizationRegistry>,
    ) -> Result<LaunchResult, IpcError> {
        let paths = std::mem::take(
            &mut *self
                .0
                .lock()
                .map_err(|_| IpcError::internal("无法读取启动文件参数"))?,
        );
        let mut result = LaunchResult::default();
        if paths.is_empty() {
            return Ok(result);
        }
        let mut registry = registry
            .lock()
            .map_err(|_| IpcError::internal("无法读取启动文档"))?;
        for path in paths {
            match registry.open_selected_document(&path) {
                Ok(document) => result.documents.push(document),
                Err(error) => result.errors.push(error),
            }
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use markdown_studio::documents::authorization::ErrorCode;
    use std::fs;

    #[test]
    fn opens_nothing_without_markdown_launch_arguments() {
        let launch = LaunchDocuments::new(["--example.md", "document.txt"].map(OsString::from));
        let result = launch.open_pending(&Mutex::default()).unwrap();

        assert!(result.documents.is_empty());
        assert!(result.errors.is_empty());
    }

    #[test]
    fn opens_selected_markdown_once_and_reports_missing_files_without_blocking_valid_ones() {
        let directory = tempfile::tempdir().unwrap();
        let history = directory.path().join("history.json");
        let markdown = directory.path().join("项目 笔记.MARKDOWN");
        let missing = directory.path().join("不存在.md");
        fs::write(&markdown, "# 启动文档\n").unwrap();
        let launch = LaunchDocuments::new([missing.into_os_string(), markdown.into_os_string()]);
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
}
