use serde::{Deserialize, Serialize};
#[cfg(not(windows))]
use std::io::Read;
use std::{
    collections::HashMap,
    fs::{self, File},
    path::{Component, Path, PathBuf},
};
use uuid::Uuid;

const DOCUMENT_HISTORY_LIMIT: usize = 200;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskVersion {
    pub file_id: String,
    pub hash: String,
    pub length: u64,
    pub modified: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct AuthorizationToken(Uuid);

impl AuthorizationToken {
    fn new() -> Self {
        Self(Uuid::new_v4())
    }

    pub fn as_string(self) -> String {
        self.0.to_string()
    }
}

impl Serialize for AuthorizationToken {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.0.to_string())
    }
}

impl<'de> Deserialize<'de> for AuthorizationToken {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let value = String::deserialize(deserializer)?;
        Uuid::parse_str(&value)
            .map(Self)
            .map_err(serde::de::Error::custom)
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IpcError {
    pub code: ErrorCode,
    pub message: String,
    pub retryable: bool,
    pub operation_id: Option<String>,
    pub details: Option<serde_json::Value>,
}

impl IpcError {
    fn from_io(error: std::io::Error) -> Self {
        let code = match error.kind() {
            std::io::ErrorKind::NotFound => ErrorCode::NotFound,
            std::io::ErrorKind::PermissionDenied => ErrorCode::PermissionDenied,
            _ => ErrorCode::PathOutOfScope,
        };
        Self::new(code, "The authorized entry could not be accessed")
    }

    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            retryable: false,
            operation_id: None,
            details: None,
        }
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self {
            code: ErrorCode::PermissionDenied,
            message: message.into(),
            retryable: true,
            operation_id: None,
            details: None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    NotFound,
    PermissionDenied,
    PathOutOfScope,
    InvalidName,
    AlreadyExists,
    UnsupportedEncoding,
    ReadOnly,
    SaveFailed,
    DiskFull,
    FileBusy,
    Conflict,
    ConflictDuringCommit,
    ResourceBlocked,
    RenderTimeout,
    ExportFailed,
    Cancelled,
    InvalidToken,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryInspection {
    pub name: String,
    pub is_directory: bool,
    pub identity: FileIdentity,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderEntry {
    pub name: String,
    pub is_directory: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenFolder {
    pub token: AuthorizationToken,
    pub name: String,
    pub entries: Vec<FolderEntry>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LineEnding {
    Lf,
    CrLf,
    Cr,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextMetadata {
    pub bom: bool,
    pub line_endings: Vec<LineEnding>,
    pub trailing_newline: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenDocument {
    pub token: AuthorizationToken,
    pub name: String,
    pub display_path: String,
    pub identity: FileIdentity,
    pub text: String,
    pub metadata: TextMetadata,
    pub read_only: bool,
    pub disk_version: DiskVersion,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub revision: u64,
    pub identity: FileIdentity,
    pub disk_version: DiskVersion,
}

pub fn decode_document(bytes: &[u8]) -> Result<(String, TextMetadata), IpcError> {
    let bom = bytes.starts_with(&[0xef, 0xbb, 0xbf]);
    let content = if bom { &bytes[3..] } else { bytes };
    let decoded = std::str::from_utf8(content).map_err(|_| {
        IpcError::new(
            ErrorCode::UnsupportedEncoding,
            "This file is not valid UTF-8 and was not opened for editing",
        )
    })?;
    let mut text = String::with_capacity(decoded.len());
    let mut line_endings = Vec::new();
    let mut characters = decoded.chars().peekable();
    while let Some(character) = characters.next() {
        match character {
            '\r' if characters.peek() == Some(&'\n') => {
                characters.next();
                text.push('\n');
                line_endings.push(LineEnding::CrLf);
            }
            '\r' => {
                text.push('\n');
                line_endings.push(LineEnding::Cr);
            }
            '\n' => {
                text.push('\n');
                line_endings.push(LineEnding::Lf);
            }
            _ => text.push(character),
        }
    }
    let trailing_newline = text.ends_with('\n');
    Ok((
        text,
        TextMetadata {
            bom,
            line_endings,
            trailing_newline,
        },
    ))
}

pub fn encode_document(text: &str, metadata: &TextMetadata) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(text.len() + usize::from(metadata.bom) * 3);
    if metadata.bom {
        bytes.extend_from_slice(&[0xef, 0xbb, 0xbf]);
    }
    let mut line_endings = metadata.line_endings.iter();
    let fallback = primary_line_ending(&metadata.line_endings);
    for character in text.chars() {
        if character != '\n' {
            let mut encoded = [0; 4];
            bytes.extend_from_slice(character.encode_utf8(&mut encoded).as_bytes());
            continue;
        }
        match line_endings.next().copied().unwrap_or(fallback) {
            LineEnding::Lf => bytes.push(b'\n'),
            LineEnding::CrLf => bytes.extend_from_slice(b"\r\n"),
            LineEnding::Cr => bytes.push(b'\r'),
        }
    }
    bytes
}

fn primary_line_ending(line_endings: &[LineEnding]) -> LineEnding {
    let mut counts = [0; 3];
    for line_ending in line_endings {
        counts[match line_ending {
            LineEnding::Lf => 0,
            LineEnding::CrLf => 1,
            LineEnding::Cr => 2,
        }] += 1;
    }
    match counts.iter().enumerate().max_by_key(|(_, count)| *count) {
        Some((1, _)) => LineEnding::CrLf,
        Some((2, _)) => LineEnding::Cr,
        _ => LineEnding::Lf,
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileIdentity {
    pub volume: u32,
    pub index: String,
}

#[derive(Clone, Debug)]
enum GrantKind {
    File,
    Directory,
    DocumentFolder,
}

#[derive(Clone, Debug)]
struct Grant {
    canonical_path: PathBuf,
    identity: FileIdentity,
    kind: GrantKind,
}

#[derive(Default)]
pub struct AuthorizationRegistry {
    grants: HashMap<AuthorizationToken, Grant>,
    document_history: Vec<PathBuf>,
    history_file: Option<PathBuf>,
}

impl AuthorizationRegistry {
    pub fn with_document_history(history_file: PathBuf) -> Self {
        let mut document_history: Vec<PathBuf> = fs::read(&history_file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        document_history.retain(|path| path.is_absolute() && is_markdown(path));
        document_history.truncate(DOCUMENT_HISTORY_LIMIT);
        Self {
            document_history,
            history_file: Some(history_file),
            ..Self::default()
        }
    }

    pub fn remember_document(&mut self, token: AuthorizationToken) {
        let Ok(path) = self.document_path(token) else {
            return;
        };
        if self.document_history.first() == Some(&path) {
            return;
        }
        self.document_history.retain(|record| *record != path);
        self.document_history.insert(0, path);
        self.document_history.truncate(DOCUMENT_HISTORY_LIMIT);
        let _ = self.persist_document_history();
    }

    fn persist_document_history(&self) -> std::io::Result<()> {
        let Some((history_file, parent)) = self
            .history_file
            .as_ref()
            .and_then(|path| path.parent().map(|parent| (path, parent)))
        else {
            return Ok(());
        };
        fs::create_dir_all(parent)?;
        let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
        serde_json::to_writer(&mut temporary, &self.document_history)?;
        temporary.as_file().sync_all()?;
        temporary.persist(history_file)?;
        Ok(())
    }

    pub fn reopen_remembered_document(
        &mut self,
        display_path: &str,
    ) -> Result<OpenDocument, IpcError> {
        let path = self
            .document_history
            .iter()
            .find(|path| document_record_path(path) == display_path)
            .ok_or_else(|| IpcError::new(ErrorCode::InvalidToken, "此历史记录尚未授权"))?;
        let entry = open_entry(path).map_err(IpcError::from_io)?;
        if entry.canonical_path != *path {
            return Err(IpcError::new(ErrorCode::PathOutOfScope, "文档路径已更改"));
        }
        let token = self.authorize_entry(entry, GrantKind::File)?;
        let document = self.read_document(token)?;
        self.remember_document(token);
        Ok(document)
    }

    pub fn authorize_file(&mut self, path: &Path) -> Result<AuthorizationToken, IpcError> {
        self.authorize(path, GrantKind::File)
    }

    pub fn open_selected_document(&mut self, path: &Path) -> Result<OpenDocument, IpcError> {
        let token = self.authorize_file(path)?;
        let document = self.read_document(token)?;
        self.remember_document(token);
        Ok(document)
    }

    pub fn authorize_directory(&mut self, path: &Path) -> Result<AuthorizationToken, IpcError> {
        self.authorize(path, GrantKind::Directory)
    }

    pub fn open_folder(&mut self, path: &Path) -> Result<OpenFolder, IpcError> {
        let token = self.authorize_directory(path)?;
        self.folder_snapshot(token, path).inspect_err(|_| {
            self.revoke(token);
        })
    }

    pub fn open_document_folder(
        &mut self,
        token: AuthorizationToken,
    ) -> Result<OpenFolder, IpcError> {
        let path = self.document_path(token)?;
        let parent = path.parent().ok_or_else(invalid_folder_entry)?;
        let entry = open_entry(parent).map_err(IpcError::from_io)?;
        if entry.canonical_path != parent {
            return Err(invalid_folder_entry());
        }
        self.inspect(token, "")?;
        let folder = self.authorize_entry(entry, GrantKind::DocumentFolder)?;
        self.folder_snapshot(folder, parent)
    }

    fn folder_snapshot(
        &self,
        token: AuthorizationToken,
        path: &Path,
    ) -> Result<OpenFolder, IpcError> {
        Ok(OpenFolder {
            token,
            name: path
                .file_name()
                .unwrap_or(path.as_os_str())
                .to_string_lossy()
                .into_owned(),
            entries: self.list_folder(token, "")?,
        })
    }

    pub fn list_folder(
        &self,
        token: AuthorizationToken,
        relative_path: &str,
    ) -> Result<Vec<FolderEntry>, IpcError> {
        let (folder, kind) = self.folder_entry(token, relative_path)?;
        if !folder.is_directory {
            return Err(invalid_folder_entry());
        }
        let mut entries = Vec::new();
        for entry in fs::read_dir(folder.canonical_path).map_err(IpcError::from_io)? {
            let Ok(entry) = entry else { continue };
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            if name.starts_with('.') || validate_name(name).is_err() {
                continue;
            }
            let Ok(metadata) = fs::symlink_metadata(entry.path()) else {
                continue;
            };
            if is_link(&metadata)
                || !(metadata.is_dir() && matches!(kind, GrantKind::Directory)
                    || metadata.is_file() && is_markdown(Path::new(name)))
            {
                continue;
            }
            entries.push(FolderEntry {
                name: name.to_owned(),
                is_directory: metadata.is_dir(),
            });
        }
        entries.sort_by_cached_key(|entry| (!entry.is_directory, entry.name.to_lowercase()));
        Ok(entries)
    }

    pub fn open_folder_document(
        &mut self,
        token: AuthorizationToken,
        relative_path: &str,
    ) -> Result<OpenDocument, IpcError> {
        let (entry, _) = self.folder_entry(token, relative_path)?;
        let file = self.authorize_entry(entry, GrantKind::File)?;
        self.read_document(file)
    }

    fn folder_entry(
        &self,
        token: AuthorizationToken,
        relative_path: &str,
    ) -> Result<(OpenEntry, &GrantKind), IpcError> {
        let grant = self.grants.get(&token).ok_or_else(|| {
            IpcError::new(ErrorCode::InvalidToken, "Authorization token is invalid")
        })?;
        if matches!(grant.kind, GrantKind::File) {
            return Err(invalid_folder_entry());
        }
        let root = open_entry(&grant.canonical_path).map_err(IpcError::from_io)?;
        if root.canonical_path != grant.canonical_path || root.identity != grant.identity {
            return Err(invalid_folder_entry());
        }
        let document_folder = matches!(grant.kind, GrantKind::DocumentFolder);
        if document_folder && !relative_path.is_empty() {
            validate_name(relative_path)?;
            if relative_path.starts_with('.') || !is_markdown(Path::new(relative_path)) {
                return Err(invalid_folder_entry());
            }
        }
        let mut path = root.canonical_path.clone();
        for component in validate_relative_path(relative_path)?.components() {
            path.push(component.as_os_str());
            let metadata = fs::symlink_metadata(&path).map_err(IpcError::from_io)?;
            if is_link(&metadata) || document_folder && !metadata.is_file() {
                return Err(invalid_folder_entry());
            }
        }
        let entry = open_entry(&path).map_err(IpcError::from_io)?;
        if !entry.canonical_path.starts_with(&root.canonical_path)
            || (document_folder
                && !relative_path.is_empty()
                && entry.canonical_path.parent() != Some(root.canonical_path.as_path()))
        {
            return Err(invalid_folder_entry());
        }
        Ok((entry, &grant.kind))
    }

    fn authorize(&mut self, path: &Path, kind: GrantKind) -> Result<AuthorizationToken, IpcError> {
        validate_selected_path(path)?;
        let entry = open_entry(path).map_err(IpcError::from_io)?;
        self.authorize_entry(entry, kind)
    }

    fn authorize_entry(
        &mut self,
        entry: OpenEntry,
        kind: GrantKind,
    ) -> Result<AuthorizationToken, IpcError> {
        match (&kind, entry.is_directory) {
            (GrantKind::File, true) | (GrantKind::Directory | GrantKind::DocumentFolder, false) => {
                return Err(IpcError::new(
                    ErrorCode::PathOutOfScope,
                    "The selected entry has an unexpected type",
                ));
            }
            _ => {}
        }
        if matches!(kind, GrantKind::File) && !is_markdown(&entry.canonical_path) {
            return Err(IpcError::new(
                ErrorCode::PathOutOfScope,
                "Only Markdown files can receive document access",
            ));
        }
        if let Some((existing, _)) = self.grants.iter().find(|(_, grant)| {
            grant.identity == entry.identity
                && match (&kind, &grant.kind) {
                    (GrantKind::File, GrantKind::File) => true,
                    (GrantKind::DocumentFolder, GrantKind::DocumentFolder) => {
                        grant.canonical_path == entry.canonical_path
                    }
                    _ => false,
                }
        }) {
            return Ok(*existing);
        }
        let token = AuthorizationToken::new();
        self.grants.insert(
            token,
            Grant {
                canonical_path: entry.canonical_path,
                identity: entry.identity,
                kind,
            },
        );
        Ok(token)
    }

    pub fn inspect(
        &self,
        token: AuthorizationToken,
        relative_path: &str,
    ) -> Result<EntryInspection, IpcError> {
        let grant = self.grants.get(&token).ok_or_else(|| {
            IpcError::new(ErrorCode::InvalidToken, "Authorization token is invalid")
        })?;
        let current_root = open_entry(&grant.canonical_path).map_err(IpcError::from_io)?;
        if current_root.identity != grant.identity {
            return Err(IpcError::new(
                ErrorCode::PathOutOfScope,
                "The authorized entry has changed",
            ));
        }
        let relative = validate_relative_path(relative_path)?;
        let target = match grant.kind {
            GrantKind::File if relative.as_os_str().is_empty() => grant.canonical_path.clone(),
            GrantKind::File => {
                return Err(IpcError::new(
                    ErrorCode::PathOutOfScope,
                    "A document token cannot access sibling entries",
                ));
            }
            GrantKind::Directory => grant.canonical_path.join(relative),
            GrantKind::DocumentFolder => return Err(invalid_folder_entry()),
        };
        let entry = open_entry(&target).map_err(IpcError::from_io)?;
        if !is_within(&grant.canonical_path, &entry.canonical_path) {
            return Err(IpcError::new(
                ErrorCode::PathOutOfScope,
                "The entry resolves outside its authorized directory",
            ));
        }
        Ok(EntryInspection {
            name: entry
                .canonical_path
                .file_name()
                .and_then(|value| value.to_str())
                .unwrap_or_default()
                .to_owned(),
            is_directory: entry.is_directory,
            identity: entry.identity,
        })
    }

    pub fn revoke(&mut self, token: AuthorizationToken) -> bool {
        self.grants.remove(&token).is_some()
    }

    pub fn document_path(&self, token: AuthorizationToken) -> Result<PathBuf, IpcError> {
        let grant = self.grants.get(&token).ok_or_else(|| {
            IpcError::new(ErrorCode::InvalidToken, "Authorization token is invalid")
        })?;
        if !matches!(grant.kind, GrantKind::File) {
            return Err(IpcError::new(
                ErrorCode::PathOutOfScope,
                "A directory token cannot be watched as a document",
            ));
        }
        Ok(grant.canonical_path.clone())
    }

    pub fn read_document(&self, token: AuthorizationToken) -> Result<OpenDocument, IpcError> {
        self.read_document_version(token, false)
    }

    pub fn read_latest_document(
        &self,
        token: AuthorizationToken,
    ) -> Result<OpenDocument, IpcError> {
        self.read_document_version(token, true)
    }

    pub fn adopt_document_version(
        &mut self,
        token: AuthorizationToken,
        expected: &DiskVersion,
    ) -> Result<OpenDocument, IpcError> {
        let document = self.read_latest_document(token)?;
        if &document.disk_version != expected {
            return Err(IpcError::new(
                ErrorCode::Conflict,
                "The file changed again before the version was confirmed",
            ));
        }
        let grant = self.grants.get_mut(&token).ok_or_else(|| {
            IpcError::new(ErrorCode::InvalidToken, "Authorization token is invalid")
        })?;
        grant.identity = FileIdentity {
            volume: document.identity.volume,
            index: document.identity.index.clone(),
        };
        Ok(document)
    }

    fn read_document_version(
        &self,
        token: AuthorizationToken,
        allow_replaced_identity: bool,
    ) -> Result<OpenDocument, IpcError> {
        let grant = self.grants.get(&token).ok_or_else(|| {
            IpcError::new(ErrorCode::InvalidToken, "Authorization token is invalid")
        })?;
        if !matches!(grant.kind, GrantKind::File) {
            return Err(IpcError::new(
                ErrorCode::PathOutOfScope,
                "A directory token cannot be read as a document",
            ));
        }
        let current = open_entry(&grant.canonical_path).map_err(IpcError::from_io)?;
        if current.canonical_path != grant.canonical_path
            || (!allow_replaced_identity && current.identity != grant.identity)
        {
            return Err(IpcError::new(
                ErrorCode::PathOutOfScope,
                "The authorized entry has changed",
            ));
        }
        let file = File::open(&grant.canonical_path).map_err(IpcError::from_io)?;
        let actual_identity = file_identity(&file).map_err(IpcError::from_io)?;
        if actual_identity != current.identity {
            return Err(IpcError::new(
                ErrorCode::PathOutOfScope,
                "The authorized entry has changed",
            ));
        }
        let read_only = file
            .metadata()
            .map_err(IpcError::from_io)?
            .permissions()
            .readonly();
        let (disk_version, bytes) =
            snapshot_document(&grant.canonical_path, &file, &actual_identity)?;
        let (text, metadata) = decode_document(&bytes)?;
        Ok(OpenDocument {
            token,
            name: grant
                .canonical_path
                .file_name()
                .and_then(|value| value.to_str())
                .unwrap_or_default()
                .to_owned(),
            display_path: grant.canonical_path.display().to_string(),
            identity: actual_identity,
            text,
            metadata,
            read_only,
            disk_version,
        })
    }

    #[cfg(windows)]
    pub fn save_document(
        &mut self,
        token: AuthorizationToken,
        text: &str,
        metadata: &TextMetadata,
        revision: u64,
        expected: &DiskVersion,
    ) -> Result<SaveResult, IpcError> {
        let grant = self.grants.get_mut(&token).ok_or_else(|| {
            IpcError::new(ErrorCode::InvalidToken, "Authorization token is invalid")
        })?;
        if !matches!(grant.kind, GrantKind::File) {
            return Err(IpcError::new(
                ErrorCode::PathOutOfScope,
                "A directory token cannot save a document",
            ));
        }
        let current = open_entry(&grant.canonical_path).map_err(IpcError::from_io)?;
        if current.identity != grant.identity {
            return Err(IpcError::new(
                ErrorCode::Conflict,
                "The authorized file identity has changed",
            ));
        }
        let (actual, _) = super::safe_save::snapshot(&grant.canonical_path)
            .map_err(|error| map_save_io_error(error, "The file could not be inspected"))?;
        if &actual != expected {
            return Err(IpcError::new(
                ErrorCode::Conflict,
                "The file changed on disk since it was opened",
            ));
        }
        let encoded = encode_document(text, metadata);
        let receipt = super::safe_save::save_with_hook(
            &grant.canonical_path,
            Some(expected),
            &encoded,
            |_| Ok(()),
        )
        .map_err(map_save_failure)?;
        let entry = open_entry(&grant.canonical_path).map_err(IpcError::from_io)?;
        grant.identity = entry.identity.clone();
        Ok(SaveResult {
            revision,
            identity: entry.identity,
            disk_version: receipt.version,
        })
    }

    #[cfg(windows)]
    pub fn save_new_document(
        &mut self,
        path: &Path,
        text: &str,
        metadata: &TextMetadata,
    ) -> Result<OpenDocument, IpcError> {
        validate_selected_path(path)?;
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .ok_or_else(|| IpcError::new(ErrorCode::InvalidName, "The filename is invalid"))?;
        validate_name(name)?;
        let extension = path
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or_default();
        let mut target = path.to_path_buf();
        if extension.is_empty() {
            target.set_extension("md");
        } else if !extension.eq_ignore_ascii_case("md")
            && !extension.eq_ignore_ascii_case("markdown")
        {
            return Err(IpcError::new(
                ErrorCode::InvalidName,
                "Save Markdown documents with a .md or .markdown extension",
            ));
        }
        let target_name = target
            .file_name()
            .and_then(|value| value.to_str())
            .ok_or_else(|| IpcError::new(ErrorCode::InvalidName, "The filename is invalid"))?;
        validate_name(target_name)?;
        if target.exists() {
            return Err(IpcError::new(
                ErrorCode::AlreadyExists,
                "The target already exists; it was not overwritten",
            ));
        }
        let encoded = encode_document(text, metadata);
        let receipt = super::safe_save::save_with_hook(&target, None, &encoded, |_| Ok(()))
            .map_err(map_save_failure)?;
        let token = self.authorize_file(&target)?;
        let mut document = self.read_document(token)?;
        document.disk_version = receipt.version;
        Ok(document)
    }
}

fn snapshot_document(
    path: &Path,
    _file: &File,
    identity: &FileIdentity,
) -> Result<(DiskVersion, Vec<u8>), IpcError> {
    #[cfg(windows)]
    {
        let (version, bytes) = super::safe_save::snapshot(path)
            .map_err(|error| map_save_io_error(error, "The file could not be read"))?;
        if disk_file_identity(&version.file_id)? != *identity {
            return Err(IpcError::new(
                ErrorCode::PathOutOfScope,
                "The authorized entry has changed",
            ));
        }
        Ok((version, bytes))
    }
    #[cfg(not(windows))]
    {
        let mut file = _file;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).map_err(IpcError::from_io)?;
        let modified = file
            .metadata()
            .and_then(|metadata| metadata.modified())
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|duration| duration.as_nanos() as u64)
            .unwrap_or_default();
        Ok((
            DiskVersion {
                file_id: format!("{}:{}", identity.volume, identity.index),
                hash: blake3::hash(&bytes).to_hex().to_string(),
                length: bytes.len() as u64,
                modified,
            },
            bytes,
        ))
    }
}

#[cfg(windows)]
fn disk_file_identity(file_id: &str) -> Result<FileIdentity, IpcError> {
    let mut parts = file_id.split(':');
    let volume = parts
        .next()
        .and_then(|value| value.parse().ok())
        .ok_or_else(|| IpcError::new(ErrorCode::Conflict, "The disk identity is invalid"))?;
    let high = parts
        .next()
        .and_then(|value| value.parse::<u32>().ok())
        .ok_or_else(|| IpcError::new(ErrorCode::Conflict, "The disk identity is invalid"))?;
    let low = parts
        .next()
        .and_then(|value| value.parse::<u32>().ok())
        .ok_or_else(|| IpcError::new(ErrorCode::Conflict, "The disk identity is invalid"))?;
    if parts.next().is_some() {
        return Err(IpcError::new(
            ErrorCode::Conflict,
            "The disk identity is invalid",
        ));
    }
    Ok(FileIdentity {
        volume,
        index: format!("{high:08x}{low:08x}"),
    })
}

#[cfg(windows)]
fn map_save_io_error(error: std::io::Error, message: &str) -> IpcError {
    let code = match error.kind() {
        std::io::ErrorKind::NotFound => ErrorCode::NotFound,
        std::io::ErrorKind::PermissionDenied => ErrorCode::PermissionDenied,
        _ if error.raw_os_error() == Some(112) => ErrorCode::DiskFull,
        _ if matches!(error.raw_os_error(), Some(32 | 33)) => ErrorCode::FileBusy,
        _ => ErrorCode::SaveFailed,
    };
    IpcError::new(code, message)
}

#[cfg(windows)]
fn map_save_failure(failure: super::safe_save::SaveFailure) -> IpcError {
    let code = match failure.code {
        "CONFLICT" => ErrorCode::Conflict,
        "CONFLICT_DURING_COMMIT" => ErrorCode::ConflictDuringCommit,
        _ => failure
            .cause
            .map(|error| map_save_io_error(error, "The file could not be saved").code)
            .unwrap_or(ErrorCode::SaveFailed),
    };
    let mut result = IpcError::new(code, "The file could not be saved safely");
    result.retryable = matches!(
        code,
        ErrorCode::DiskFull | ErrorCode::FileBusy | ErrorCode::SaveFailed
    );
    if let Some(recovery) = failure.recovery {
        result.details = Some(serde_json::json!({ "recoveryAvailable": true }));
        result.operation_id = Some(
            recovery
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into(),
        );
    }
    result
}

pub fn validate_name(name: &str) -> Result<(), IpcError> {
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.ends_with([' ', '.'])
        || name.encode_utf16().count() > 255
        || name
            .chars()
            .any(|character| character < '\u{20}' || "<>:\"/\\|?*".contains(character))
    {
        return Err(IpcError::new(
            ErrorCode::InvalidName,
            "The entry name is not valid on Windows",
        ));
    }
    let stem = name.split('.').next().unwrap_or_default().to_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ["COM", "LPT"].iter().any(|prefix| {
            stem.strip_prefix(prefix).is_some_and(|suffix| {
                matches!(
                    suffix,
                    "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        });
    if reserved {
        return Err(IpcError::new(
            ErrorCode::InvalidName,
            "The entry name is reserved by Windows",
        ));
    }
    Ok(())
}

fn validate_relative_path(value: &str) -> Result<PathBuf, IpcError> {
    if value.is_empty() {
        return Ok(PathBuf::new());
    }
    if value.starts_with(['\\', '/']) || value.contains(':') || value.contains('\0') {
        return Err(IpcError::new(
            ErrorCode::PathOutOfScope,
            "Only relative paths are accepted",
        ));
    }
    let normalized = value.replace('\\', "/");
    let mut result = PathBuf::new();
    for component in normalized.split('/') {
        if component.is_empty() || component == "." || component == ".." {
            return Err(IpcError::new(
                ErrorCode::PathOutOfScope,
                "The relative path contains an invalid component",
            ));
        }
        validate_name(component)?;
        result.push(component);
    }
    for component in result.components() {
        if !matches!(component, Component::Normal(_)) {
            return Err(IpcError::new(
                ErrorCode::PathOutOfScope,
                "Only normal relative path components are accepted",
            ));
        }
    }
    Ok(result)
}

pub fn validate_selected_path(path: &Path) -> Result<(), IpcError> {
    let raw = path.to_string_lossy();
    if raw.starts_with(r"\\.\") || raw.starts_with(r"\\?\GLOBALROOT\") {
        return Err(IpcError::new(
            ErrorCode::PathOutOfScope,
            "Device paths are not supported",
        ));
    }
    for component in path.components() {
        if !matches!(component, Component::Prefix(_))
            && component.as_os_str().to_string_lossy().contains(':')
        {
            return Err(IpcError::new(
                ErrorCode::PathOutOfScope,
                "Alternate data streams are not supported",
            ));
        }
    }
    Ok(())
}

fn is_markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            extension.eq_ignore_ascii_case("md") || extension.eq_ignore_ascii_case("markdown")
        })
}

fn document_record_path(path: &Path) -> String {
    let display = path.to_string_lossy();
    #[cfg(windows)]
    {
        if let Some(unc) = display.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{unc}");
        }
        if let Some(drive) = display.strip_prefix(r"\\?\")
            && matches!(drive.as_bytes(), [letter, b':', b'\\', ..] if letter.is_ascii_alphabetic())
        {
            return drive.to_owned();
        }
    }
    display.into_owned()
}

fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes()
            & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT
            != 0
    }
    #[cfg(not(windows))]
    metadata.file_type().is_symlink()
}

fn invalid_folder_entry() -> IpcError {
    IpcError::new(ErrorCode::PathOutOfScope, "无法访问所选工作区中的这条路径")
}

fn is_within(root: &Path, target: &Path) -> bool {
    let root = root.components().map(component_key).collect::<Vec<_>>();
    let target = target.components().map(component_key).collect::<Vec<_>>();
    target.len() >= root.len() && target[..root.len()] == root
}

fn component_key(component: Component<'_>) -> String {
    component.as_os_str().to_string_lossy().to_lowercase()
}

struct OpenEntry {
    canonical_path: PathBuf,
    identity: FileIdentity,
    is_directory: bool,
}

#[cfg(windows)]
fn open_entry(path: &Path) -> std::io::Result<OpenEntry> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use windows_sys::Win32::{
        Foundation::TRUE,
        Storage::FileSystem::{
            BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY, FILE_FLAG_BACKUP_SEMANTICS,
            GetFileInformationByHandle,
        },
    };

    let canonical_path = fs::canonicalize(path)?;
    let metadata = fs::metadata(&canonical_path)?;
    let file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
        .open(&canonical_path)?;
    let handle = file.as_raw_handle();
    let mut information = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(handle, &mut information) } != TRUE {
        return Err(std::io::Error::last_os_error());
    }
    Ok(OpenEntry {
        canonical_path,
        identity: FileIdentity {
            volume: information.dwVolumeSerialNumber,
            index: format!(
                "{:08x}{:08x}",
                information.nFileIndexHigh, information.nFileIndexLow
            ),
        },
        is_directory: metadata.is_dir()
            || information.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0,
    })
}

#[cfg(windows)]
fn file_identity(file: &File) -> std::io::Result<FileIdentity> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::{
        Foundation::TRUE,
        Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle},
    };
    let mut information = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut information) } != TRUE {
        return Err(std::io::Error::last_os_error());
    }
    Ok(FileIdentity {
        volume: information.dwVolumeSerialNumber,
        index: format!(
            "{:08x}{:08x}",
            information.nFileIndexHigh, information.nFileIndexLow
        ),
    })
}

#[cfg(not(windows))]
fn file_identity(file: &File) -> std::io::Result<FileIdentity> {
    use std::os::unix::fs::MetadataExt;
    let metadata = file.metadata()?;
    Ok(FileIdentity {
        volume: metadata.dev() as u32,
        index: metadata.ino().to_string(),
    })
}

#[cfg(not(windows))]
fn open_entry(path: &Path) -> std::io::Result<OpenEntry> {
    let canonical_path = fs::canonicalize(path)?;
    let metadata = fs::metadata(&canonical_path)?;
    use std::os::unix::fs::MetadataExt;
    Ok(OpenEntry {
        canonical_path,
        identity: FileIdentity {
            volume: metadata.dev() as u32,
            index: metadata.ino().to_string(),
        },
        is_directory: metadata.is_dir(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn rejects_invalid_windows_names_and_device_paths() {
        for name in [
            "", ".", "..", "notes.", "notes ", "a:b", "NUL", "com1.txt", "bad?.md",
        ] {
            assert!(validate_name(name).is_err(), "accepted {name:?}");
        }
        for path in [
            "../outside.md",
            "..\\outside.md",
            "C:\\secret.md",
            "\\\\server\\share\\a.md",
            "\\\\.\\COM1",
            "notes.md:secret",
        ] {
            assert!(validate_relative_path(path).is_err(), "accepted {path:?}");
        }
    }

    #[test]
    fn accepts_unicode_spaces_and_nested_relative_names() {
        validate_name("我的 文件").unwrap();
        assert_eq!(
            validate_relative_path("子目录/我的 文件.md").unwrap(),
            PathBuf::from("子目录").join("我的 文件.md")
        );
    }

    #[test]
    fn tokens_are_scoped_to_identity_and_revoke_cleanly() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("中文 文件.md");
        fs::write(&path, "content").unwrap();
        let mut registry = AuthorizationRegistry::default();
        let token = registry.authorize_file(&path).unwrap();
        let invalid: AuthorizationToken =
            serde_json::from_str("\"00000000-0000-0000-0000-000000000001\"").unwrap();
        assert_eq!(
            registry.inspect(invalid, "").unwrap_err().code,
            ErrorCode::InvalidToken
        );
        assert!(registry.inspect(token, "").is_ok());
        assert_eq!(
            registry.inspect(token, "sibling.md").unwrap_err().code,
            ErrorCode::PathOutOfScope
        );
        assert!(registry.revoke(token));
        assert_eq!(
            registry.inspect(token, "").unwrap_err().code,
            ErrorCode::InvalidToken
        );
    }

    #[test]
    fn directory_tokens_reject_out_of_scope_junction_targets() {
        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let external_file = outside.path().join("secret.md");
        fs::write(&external_file, "secret").unwrap();
        let junction = root.path().join("escape");
        #[cfg(windows)]
        {
            let status = std::process::Command::new("cmd.exe")
                .args(["/D", "/C", "mklink", "/J"])
                .arg(&junction)
                .arg(outside.path())
                .status()
                .unwrap();
            assert!(status.success());
        }
        #[cfg(not(windows))]
        std::os::unix::fs::symlink(outside.path(), &junction).unwrap();
        let mut registry = AuthorizationRegistry::default();
        let token = registry.authorize_directory(root.path()).unwrap();
        assert!(registry.list_folder(token, "").unwrap().is_empty());
        assert_eq!(
            registry.list_folder(token, "escape").unwrap_err().code,
            ErrorCode::PathOutOfScope
        );
        assert_eq!(
            registry
                .open_folder_document(token, "escape/secret.md")
                .unwrap_err()
                .code,
            ErrorCode::PathOutOfScope
        );
        assert_eq!(
            registry
                .inspect(token, "escape/secret.md")
                .unwrap_err()
                .code,
            ErrorCode::PathOutOfScope
        );
        assert!(registry.inspect(token, "escape").unwrap_err().code == ErrorCode::PathOutOfScope);
    }

    #[test]
    fn workspace_lists_subfolders_and_opens_markdown_files_only() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join("笔记")).unwrap();
        fs::write(root.path().join("笔记/中文 文档.MARKDOWN"), "# 可编辑").unwrap();
        fs::write(root.path().join("readme.md"), "# root").unwrap();
        fs::write(root.path().join("notes.txt"), "ignored").unwrap();
        let mut registry = AuthorizationRegistry::default();
        let folder = registry.open_folder(root.path()).unwrap();
        let names: Vec<_> = folder
            .entries
            .iter()
            .map(|entry| entry.name.as_str())
            .collect();
        assert_eq!(names, ["笔记", "readme.md"]);
        assert_eq!(
            registry.list_folder(folder.token, "笔记").unwrap()[0].name,
            "中文 文档.MARKDOWN"
        );
        let document = registry
            .open_folder_document(folder.token, "笔记/中文 文档.MARKDOWN")
            .unwrap();
        assert_eq!(document.text, "# 可编辑");
        assert_eq!(
            registry.list_folder(document.token, "").unwrap_err().code,
            ErrorCode::PathOutOfScope
        );
        assert_eq!(
            registry
                .open_folder_document(folder.token, "notes.txt")
                .unwrap_err()
                .code,
            ErrorCode::PathOutOfScope
        );
        assert_eq!(
            registry
                .open_folder_document(folder.token, "../outside.md")
                .unwrap_err()
                .code,
            ErrorCode::PathOutOfScope
        );
    }

    #[test]
    fn document_folder_lists_and_opens_only_immediate_markdown_files() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join("子目录.md")).unwrap();
        fs::write(root.path().join("子目录.md/嵌套.md"), "nested").unwrap();
        fs::write(root.path().join(".hidden.md"), "hidden").unwrap();
        fs::write(root.path().join("notes.txt"), "ignored").unwrap();
        let current = root.path().join("README.MD");
        fs::write(&current, "# current").unwrap();
        fs::write(root.path().join("agenda.markdown"), "# agenda").unwrap();

        let mut registry = AuthorizationRegistry::default();
        let current_token = registry.authorize_file(&current).unwrap();
        let folder = registry.open_document_folder(current_token).unwrap();
        let names: Vec<_> = folder
            .entries
            .iter()
            .map(|entry| entry.name.as_str())
            .collect();
        assert_eq!(names, ["agenda.markdown", "README.MD"]);
        let sibling = registry
            .open_folder_document(folder.token, "agenda.markdown")
            .unwrap();
        assert_eq!(sibling.text, "# agenda");
        assert_eq!(
            registry.open_document_folder(sibling.token).unwrap().token,
            folder.token
        );
        assert!(registry.inspect(current_token, "agenda.markdown").is_err());
        assert!(registry.open_document_folder(folder.token).is_err());
        assert!(registry.list_folder(folder.token, "子目录.md").is_err());
        for name in ["子目录.md/嵌套.md", "子目录.md", "notes.txt", ".hidden.md"] {
            assert!(registry.open_folder_document(folder.token, name).is_err());
        }
    }

    #[test]
    fn only_native_history_authorizes_reopening_after_restart() {
        let root = tempfile::tempdir().unwrap();
        let history = root.path().join("userdata/document-access-history.json");
        let allowed = root.path().join("项目记录.MD");
        let unrelated = root.path().join("unrelated.md");
        fs::write(&allowed, "# 项目记录").unwrap();
        fs::write(&unrelated, "not authorized").unwrap();
        let allowed_path = document_record_path(&fs::canonicalize(&allowed).unwrap());
        let unrelated_path = document_record_path(&fs::canonicalize(&unrelated).unwrap());

        let mut first = AuthorizationRegistry::with_document_history(history.clone());
        let token = first.authorize_file(&allowed).unwrap();
        first.remember_document(token);
        drop(first);

        let mut restarted = AuthorizationRegistry::with_document_history(history);
        assert_eq!(
            restarted.read_document(token).unwrap_err().code,
            ErrorCode::InvalidToken
        );
        assert_eq!(
            restarted
                .reopen_remembered_document(&allowed_path)
                .unwrap()
                .text,
            "# 项目记录"
        );
        assert_eq!(
            restarted
                .reopen_remembered_document(&unrelated_path)
                .unwrap_err()
                .code,
            ErrorCode::InvalidToken
        );
        fs::remove_file(allowed).unwrap();
        assert_eq!(
            restarted
                .reopen_remembered_document(&allowed_path)
                .unwrap_err()
                .code,
            ErrorCode::NotFound
        );
    }

    #[test]
    fn replacing_authorized_file_invalidates_identity() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("notes.md");
        let replacement = directory.path().join("replacement.md");
        fs::write(&path, "first").unwrap();
        fs::write(&replacement, "second").unwrap();
        let mut registry = AuthorizationRegistry::default();
        let token = registry.authorize_file(&path).unwrap();
        fs::remove_file(&path).unwrap();
        fs::rename(&replacement, &path).unwrap();
        assert_eq!(
            registry.inspect(token, "").unwrap_err().code,
            ErrorCode::PathOutOfScope
        );
    }

    #[test]
    fn latest_version_requires_explicit_adoption_after_file_replacement() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("notes.md");
        let replacement = directory.path().join("replacement.md");
        fs::write(&path, "base").unwrap();
        fs::write(&replacement, "disk").unwrap();
        let mut registry = AuthorizationRegistry::default();
        let token = registry.authorize_file(&path).unwrap();
        let baseline = registry.read_document(token).unwrap();
        fs::remove_file(&path).unwrap();
        fs::rename(&replacement, &path).unwrap();

        assert_eq!(
            registry.read_document(token).unwrap_err().code,
            ErrorCode::PathOutOfScope
        );
        let latest = registry.read_latest_document(token).unwrap();
        assert_eq!(latest.text, "disk");
        assert_eq!(
            registry
                .adopt_document_version(token, &baseline.disk_version)
                .unwrap_err()
                .code,
            ErrorCode::Conflict
        );
        registry
            .adopt_document_version(token, &latest.disk_version)
            .unwrap();
        assert_eq!(registry.read_document(token).unwrap().text, "disk");
    }

    #[test]
    fn missing_authorized_file_is_not_recreated_by_latest_read() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("notes.md");
        fs::write(&path, "base").unwrap();
        let mut registry = AuthorizationRegistry::default();
        let token = registry.authorize_file(&path).unwrap();
        fs::remove_file(&path).unwrap();
        assert_eq!(
            registry.read_latest_document(token).unwrap_err().code,
            ErrorCode::NotFound
        );
        assert!(!path.exists());
    }

    #[test]
    fn preserves_utf8_bom_mixed_line_endings_and_trailing_newline() {
        let bytes = b"\xef\xbb\xbffirst\r\nsecond\nthird\rfourth";
        let (text, metadata) = decode_document(bytes).unwrap();
        assert_eq!(text, "first\nsecond\nthird\nfourth");
        assert!(metadata.bom);
        assert_eq!(
            metadata.line_endings,
            vec![LineEnding::CrLf, LineEnding::Lf, LineEnding::Cr]
        );
        assert!(!metadata.trailing_newline);
        assert_eq!(encode_document(&text, &metadata), bytes);
    }

    #[test]
    fn preserves_lf_trailing_newline_and_rejects_non_utf8() {
        let bytes = b"one\ntwo\n";
        let (text, metadata) = decode_document(bytes).unwrap();
        assert_eq!(text, "one\ntwo\n");
        assert!(!metadata.bom);
        assert!(metadata.trailing_newline);
        assert_eq!(encode_document(&text, &metadata), bytes);
        assert_eq!(
            decode_document(&[0xff, 0xfe]).unwrap_err().code,
            ErrorCode::UnsupportedEncoding
        );
    }

    #[test]
    fn opens_markdown_with_metadata_and_reuses_file_authorization() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("notes.markdown");
        let bytes = b"\xef\xbb\xbffirst\r\nsecond\n";
        fs::write(&path, bytes).unwrap();
        let mut registry = AuthorizationRegistry::default();
        let token = registry.authorize_file(&path).unwrap();
        assert_eq!(registry.authorize_file(&path).unwrap(), token);

        let document = registry.read_document(token).unwrap();
        assert_eq!(document.token, token);
        assert_eq!(document.name, "notes.markdown");
        assert_eq!(document.text, "first\nsecond\n");
        assert!(document.metadata.bom);
        assert!(document.metadata.trailing_newline);
        assert_eq!(
            document.metadata.line_endings,
            vec![LineEnding::CrLf, LineEnding::Lf]
        );
        assert_eq!(encode_document(&document.text, &document.metadata), bytes);
        assert_eq!(document.disk_version.length, bytes.len() as u64);
        assert_eq!(
            document.disk_version.hash,
            blake3::hash(bytes).to_hex().to_string()
        );
    }

    #[test]
    fn rejects_device_and_alternate_data_stream_paths() {
        assert_eq!(
            validate_selected_path(Path::new(r"\\.\COM1"))
                .unwrap_err()
                .code,
            ErrorCode::PathOutOfScope
        );
        assert_eq!(
            validate_selected_path(Path::new(r"C:\notes.md:secret"))
                .unwrap_err()
                .code,
            ErrorCode::PathOutOfScope
        );
        assert_eq!(
            validate_selected_path(Path::new("notes.md:secret.md"))
                .unwrap_err()
                .code,
            ErrorCode::PathOutOfScope
        );
    }
}
