use crate::file_watch::FileWatchRegistry;
use crate::incoming_documents::{IncomingDocuments, IncomingDocumentsResult};
use markdown_studio::documents::authorization::{
    AuthorizationRegistry, AuthorizationToken, DiskVersion, EntryInspection, ErrorCode,
    FolderEntry, IpcError, OpenDocument, OpenFolder, SaveResult, TextMetadata,
};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub fn inspect_authorized_entry(
    window: WebviewWindow,
    registry: State<'_, std::sync::Mutex<AuthorizationRegistry>>,
    token: AuthorizationToken,
    relative_path: String,
) -> Result<EntryInspection, IpcError> {
    if window.label() != "main" {
        return Err(window_error());
    }
    registry
        .lock()
        .map_err(|_| IpcError::internal("The authorization service is unavailable"))?
        .inspect(token, &relative_path)
}

#[tauri::command]
pub async fn choose_and_open_documents(
    window: WebviewWindow,
    registry: State<'_, std::sync::Mutex<AuthorizationRegistry>>,
) -> Result<Vec<OpenDocument>, IpcError> {
    if window.label() != "main" {
        return Err(window_error());
    }
    let selected = tauri::async_runtime::spawn_blocking(move || {
        window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("打开 Markdown 文件")
            .add_filter("Markdown", &["md", "markdown"])
            .blocking_pick_files()
    })
    .await
    .map_err(|_| IpcError::internal("The file picker could not be started"))?;
    let Some(selected) = selected else {
        return Ok(Vec::new());
    };
    let mut guard = registry
        .lock()
        .map_err(|_| IpcError::internal("The authorization service is unavailable"))?;
    selected
        .into_iter()
        .map(|file| {
            let path = file.into_path().map_err(|_| {
                IpcError::new(
                    markdown_studio::documents::authorization::ErrorCode::PathOutOfScope,
                    "The selected path is not a local file",
                )
            })?;
            guard.open_selected_document(&path)
        })
        .collect()
}

#[tauri::command]
pub async fn open_pending_documents(
    window: WebviewWindow,
    registry: State<'_, std::sync::Mutex<AuthorizationRegistry>>,
    incoming: State<'_, IncomingDocuments>,
) -> Result<IncomingDocumentsResult, IpcError> {
    if window.label() != "main" {
        return Err(window_error());
    }
    incoming.open_pending(&registry)
}

#[tauri::command]
pub async fn choose_and_open_folder(
    window: WebviewWindow,
    registry: State<'_, std::sync::Mutex<AuthorizationRegistry>>,
) -> Result<Option<OpenFolder>, IpcError> {
    if window.label() != "main" {
        return Err(window_error());
    }
    let selection = tauri::async_runtime::spawn_blocking(move || {
        window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("打开 Markdown 文件夹")
            .blocking_pick_folder()
    })
    .await
    .map_err(|_| IpcError::internal("无法打开文件夹选择对话框"))?;
    let Some(selection) = selection else {
        return Ok(None);
    };
    let path = selection
        .into_path()
        .map_err(|_| IpcError::new(ErrorCode::PathOutOfScope, "请选择本地文件夹"))?;
    registry
        .lock()
        .map_err(|_| IpcError::internal("无法访问工作区"))?
        .open_folder(&path)
        .map(Some)
}

#[tauri::command]
pub async fn open_document_folder(
    window: WebviewWindow,
    registry: State<'_, std::sync::Mutex<AuthorizationRegistry>>,
    token: AuthorizationToken,
) -> Result<OpenFolder, IpcError> {
    if window.label() != "main" {
        return Err(window_error());
    }
    registry
        .lock()
        .map_err(|_| IpcError::internal("无法读取文档所在文件夹"))?
        .open_document_folder(token)
}

#[tauri::command]
pub async fn list_folder(
    window: WebviewWindow,
    registry: State<'_, std::sync::Mutex<AuthorizationRegistry>>,
    token: AuthorizationToken,
    relative_path: String,
) -> Result<Vec<FolderEntry>, IpcError> {
    if window.label() != "main" {
        return Err(window_error());
    }
    registry
        .lock()
        .map_err(|_| IpcError::internal("无法访问工作区"))?
        .list_folder(token, &relative_path)
}

#[tauri::command]
pub async fn open_folder_document(
    window: WebviewWindow,
    registry: State<'_, std::sync::Mutex<AuthorizationRegistry>>,
    token: AuthorizationToken,
    relative_path: String,
) -> Result<OpenDocument, IpcError> {
    if window.label() != "main" {
        return Err(window_error());
    }
    let mut guard = registry
        .lock()
        .map_err(|_| IpcError::internal("无法访问工作区"))?;
    let document = guard.open_folder_document(token, &relative_path)?;
    guard.remember_document(document.token);
    Ok(document)
}

#[tauri::command]
pub fn open_document(
    window: WebviewWindow,
    registry: State<'_, std::sync::Mutex<AuthorizationRegistry>>,
    token: AuthorizationToken,
) -> Result<OpenDocument, IpcError> {
    if window.label() != "main" {
        return Err(window_error());
    }
    registry
        .lock()
        .map_err(|_| IpcError::internal("The authorization service is unavailable"))?
        .read_document(token)
}

#[tauri::command]
pub async fn reopen_remembered_document(
    window: WebviewWindow,
    registry: State<'_, std::sync::Mutex<AuthorizationRegistry>>,
    display_path: String,
) -> Result<OpenDocument, IpcError> {
    if window.label() != "main" {
        return Err(window_error());
    }
    registry
        .lock()
        .map_err(|_| IpcError::internal("无法读取历史文件"))?
        .reopen_remembered_document(&display_path)
}

#[tauri::command]
pub fn watch_document(
    window: WebviewWindow,
    app: AppHandle,
    registry: State<'_, std::sync::Mutex<AuthorizationRegistry>>,
    watches: State<'_, std::sync::Mutex<FileWatchRegistry>>,
    token: AuthorizationToken,
) -> Result<(), IpcError> {
    if window.label() != "main" {
        return Err(window_error());
    }
    let path = registry
        .lock()
        .map_err(|_| IpcError::internal("The authorization service is unavailable"))?
        .document_path(token)?;
    watches
        .lock()
        .map_err(|_| IpcError::internal("The file watcher is unavailable"))?
        .watch(app, token.as_string(), &path)
        .map_err(|_| IpcError::internal("The document could not be watched"))
}

#[tauri::command]
pub fn read_latest_document(
    window: WebviewWindow,
    registry: State<'_, std::sync::Mutex<AuthorizationRegistry>>,
    token: AuthorizationToken,
) -> Result<OpenDocument, IpcError> {
    if window.label() != "main" {
        return Err(window_error());
    }
    registry
        .lock()
        .map_err(|_| IpcError::internal("The authorization service is unavailable"))?
        .read_latest_document(token)
}

#[tauri::command]
pub fn adopt_document_version(
    window: WebviewWindow,
    registry: State<'_, std::sync::Mutex<AuthorizationRegistry>>,
    token: AuthorizationToken,
    expected_disk_version: DiskVersion,
) -> Result<OpenDocument, IpcError> {
    if window.label() != "main" {
        return Err(window_error());
    }
    registry
        .lock()
        .map_err(|_| IpcError::internal("The authorization service is unavailable"))?
        .adopt_document_version(token, &expected_disk_version)
}

#[tauri::command]
pub fn unwatch_document(
    window: WebviewWindow,
    watches: State<'_, std::sync::Mutex<FileWatchRegistry>>,
    token: AuthorizationToken,
) -> Result<(), IpcError> {
    if window.label() != "main" {
        return Err(window_error());
    }
    watches
        .lock()
        .map_err(|_| IpcError::internal("The file watcher is unavailable"))?
        .unwatch(&token.as_string());
    Ok(())
}

#[tauri::command]
pub fn save_document(
    window: WebviewWindow,
    registry: State<'_, std::sync::Mutex<AuthorizationRegistry>>,
    token: AuthorizationToken,
    text: String,
    metadata: TextMetadata,
    revision: u64,
    expected_disk_version: DiskVersion,
) -> Result<SaveResult, IpcError> {
    if window.label() != "main" {
        return Err(window_error());
    }
    #[cfg(windows)]
    {
        registry
            .lock()
            .map_err(|_| IpcError::internal("The authorization service is unavailable"))?
            .save_document(token, &text, &metadata, revision, &expected_disk_version)
    }
    #[cfg(not(windows))]
    {
        let _ = (
            registry,
            token,
            text,
            metadata,
            revision,
            expected_disk_version,
        );
        Err(IpcError::new(
            markdown_studio::documents::authorization::ErrorCode::SaveFailed,
            "Safe saving is supported only on validated Windows NTFS volumes",
        ))
    }
}

#[tauri::command]
pub async fn save_document_as(
    window: WebviewWindow,
    registry: State<'_, std::sync::Mutex<AuthorizationRegistry>>,
    text: String,
    metadata: TextMetadata,
    revision: u64,
) -> Result<Option<OpenDocument>, IpcError> {
    if window.label() != "main" {
        return Err(window_error());
    }
    let selected = tauri::async_runtime::spawn_blocking(move || {
        window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("另存 Markdown 文件")
            .set_file_name("未命名.md")
            .add_filter("Markdown", &["md", "markdown"])
            .blocking_save_file()
    })
    .await
    .map_err(|_| IpcError::internal("The save dialog could not be started"))?;
    let Some(selected) = selected else {
        return Ok(None);
    };
    let path = selected.into_path().map_err(|_| {
        IpcError::new(
            markdown_studio::documents::authorization::ErrorCode::PathOutOfScope,
            "The selected path is not a local file",
        )
    })?;
    let _ = revision;
    #[cfg(windows)]
    {
        let mut guard = registry
            .lock()
            .map_err(|_| IpcError::internal("The authorization service is unavailable"))?;
        let document = guard.save_new_document(&path, &text, &metadata)?;
        guard.remember_document(document.token);
        Ok(Some(document))
    }
    #[cfg(not(windows))]
    {
        let _ = (registry, text, metadata, revision, path);
        Err(IpcError::new(
            markdown_studio::documents::authorization::ErrorCode::SaveFailed,
            "Safe saving is supported only on validated Windows NTFS volumes",
        ))
    }
}

fn window_error() -> IpcError {
    IpcError::new(
        markdown_studio::documents::authorization::ErrorCode::PermissionDenied,
        "This window cannot access document files",
    )
}
