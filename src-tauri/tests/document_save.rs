#![cfg(windows)]

use markdown_studio::documents::{
    authorization::{AuthorizationRegistry, ErrorCode, TextMetadata},
    file_io::{recycle, recycle_with},
};
use std::{fs, io, os::windows::fs::OpenOptionsExt, path::Path};

fn assert_directory_contains_only(path: &Path, name: &str) {
    let names: Vec<_> = fs::read_dir(path)
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect();
    assert_eq!(names, [name]);
}

#[test]
fn repeated_saves_only_update_the_original_markdown_file() {
    let directory = tempfile::tempdir().unwrap();
    let name = "测试 文档.md";
    let path = directory.path().join(name);
    fs::write(&path, b"\xef\xbb\xbfprevious\r\ntext\r\n").unwrap();
    let mut registry = AuthorizationRegistry::default();
    let document = registry.open_selected_document(&path).unwrap();

    for (index, text) in ["longer replacement content\n", "short\n", ""]
        .iter()
        .enumerate()
    {
        let saved = registry
            .save_document(document.token, text, &document.metadata, index as u64)
            .unwrap();
        let disk = registry.read_document(document.token).unwrap();
        assert_eq!(&disk.text, text);
        assert_eq!(saved.identity, document.identity);
        assert_eq!(saved.disk_version.hash, disk.disk_version.hash);
        assert_eq!(
            fs::read(&path).unwrap(),
            format!("\u{feff}{}", text.replace('\n', "\r\n")).as_bytes()
        );
        assert_directory_contains_only(directory.path(), name);
    }
}

#[test]
fn save_as_creates_only_the_selected_document_and_does_not_overwrite() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("new");
    let metadata = TextMetadata {
        bom: false,
        line_endings: vec![],
        trailing_newline: false,
    };
    let mut registry = AuthorizationRegistry::default();
    let document = registry.save_new_document(&path, "new", &metadata).unwrap();
    assert_eq!(document.name, "new.md");
    assert_eq!(fs::read(path.with_extension("md")).unwrap(), b"new");
    assert_eq!(
        registry
            .save_new_document(&path, "different", &metadata)
            .unwrap_err()
            .code,
        ErrorCode::AlreadyExists
    );
    assert_eq!(fs::read(path.with_extension("md")).unwrap(), b"new");
    assert_directory_contains_only(directory.path(), "new.md");
}

#[test]
fn a_locked_or_deleted_file_does_not_leave_extra_files() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("notes.md");
    fs::write(&path, b"original").unwrap();
    let mut registry = AuthorizationRegistry::default();
    let document = registry.open_selected_document(&path).unwrap();

    let lock = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&path)
        .unwrap();
    assert_eq!(
        registry
            .save_document(document.token, "edit", &document.metadata, 1)
            .unwrap_err()
            .code,
        ErrorCode::FileBusy
    );
    drop(lock);
    assert_eq!(fs::read(&path).unwrap(), b"original");
    assert_directory_contains_only(directory.path(), "notes.md");

    fs::remove_file(&path).unwrap();
    assert_eq!(
        registry
            .save_document(document.token, "edit", &document.metadata, 2)
            .unwrap_err()
            .code,
        ErrorCode::NotFound
    );
    assert!(fs::read_dir(directory.path()).unwrap().next().is_none());
}

#[test]
fn recycle_failure_never_falls_back_to_unlink() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("测试 文档.md");
    let base = b"original";
    fs::write(&path, base).unwrap();
    let result = recycle_with(&path, |_| Err(io::Error::other("Injected shell failure")));
    assert!(result.is_err());
    assert_eq!(fs::read(&path).unwrap(), base);
}

#[test]
fn native_recycle_accepts_a_synthetic_file() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("测试 文档.md");
    let base = b"original";
    fs::write(&path, base).unwrap();
    recycle(&path).unwrap();
    assert!(!path.exists());
    let item = trash::os_limited::list()
        .unwrap()
        .into_iter()
        .find(|item| item.original_path() == path)
        .expect("item must be recoverable in Windows Recycle Bin");
    trash::os_limited::restore_all([item]).unwrap();
    assert_eq!(fs::read(&path).unwrap(), base);
}
