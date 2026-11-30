use markdown_studio::documents::authorization::{ErrorCode, IpcError};
#[cfg(any(windows, test))]
use markdown_studio::documents::authorization::{validate_name, validate_selected_path};
#[cfg(any(windows, test))]
use std::{
    io::Write,
    path::{Path, PathBuf},
};
#[cfg(windows)]
use tauri::Manager;
use tauri::WebviewWindow;
#[cfg(windows)]
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub async fn export_document(
    window: WebviewWindow,
    name: String,
    html: String,
) -> Result<Option<String>, IpcError> {
    if window.label() != "main" {
        return Err(IpcError::new(
            ErrorCode::PermissionDenied,
            "当前窗口不能导出文档",
        ));
    }
    if html.len() > 32 * 1024 * 1024 {
        return Err(export_error("导出内容超过 32 MiB"));
    }
    #[cfg(not(windows))]
    {
        let _ = name;
        Err(export_error("PDF 导出仅支持 Windows"))
    }
    #[cfg(windows)]
    {
        export_pdf(window, name, html).await
    }
}

#[cfg(windows)]
async fn export_pdf(
    window: WebviewWindow,
    name: String,
    html: String,
) -> Result<Option<String>, IpcError> {
    let file_name = if validate_name(&name).is_ok() {
        name.as_str()
    } else {
        "未命名"
    };
    let file_name = format!("{file_name}.pdf");
    let app = window.app_handle().clone();
    let selected = tauri::async_runtime::spawn_blocking(move || {
        window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("导出 PDF")
            .set_file_name(file_name)
            .add_filter("PDF", &["pdf"])
            .blocking_save_file()
    })
    .await
    .map_err(|_| export_error("无法打开导出对话框"))?;
    let Some(selected) = selected else {
        return Ok(None);
    };
    let path = selected
        .into_path()
        .map_err(|_| export_error("请选择本地导出位置"))?;
    let target = export_target(path)?;
    if target.exists() {
        return Err(existing_target());
    }

    let bytes = pdf::render(app, html).await?;
    tauri::async_runtime::spawn_blocking(move || write_export(&target, &bytes).map(Some))
        .await
        .map_err(|_| export_error("无法写入导出文件"))?
}

#[cfg(any(windows, test))]
fn export_target(mut path: PathBuf) -> Result<PathBuf, IpcError> {
    validate_selected_path(&path)?;
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| export_error("导出文件名无效"))?;
    validate_name(name)?;
    match path.extension().and_then(|value| value.to_str()) {
        None => {
            path.set_extension("pdf");
        }
        Some(value) if !value.eq_ignore_ascii_case("pdf") => {
            return Err(IpcError::new(
                ErrorCode::InvalidName,
                "导出文件名必须以 .pdf 结尾",
            ));
        }
        _ => {}
    }
    Ok(path)
}

#[cfg(any(windows, test))]
fn write_export(path: &Path, bytes: &[u8]) -> Result<String, IpcError> {
    let parent = path.parent().ok_or_else(|| export_error("导出目录无效"))?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)
        .map_err(|_| export_error("无法在所选目录创建导出文件"))?;
    temporary
        .write_all(bytes)
        .and_then(|()| temporary.as_file().sync_all())
        .map_err(|_| export_error("无法写入导出文件，请检查磁盘空间和权限"))?;
    temporary.persist_noclobber(path).map_err(|failure| {
        if failure.error.kind() == std::io::ErrorKind::AlreadyExists {
            existing_target()
        } else {
            export_error("无法保存导出文件，请检查所选目录的权限")
        }
    })?;
    Ok(path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned())
}

#[cfg(any(windows, test))]
fn existing_target() -> IpcError {
    IpcError::new(ErrorCode::AlreadyExists, "导出文件已存在，请选择其他文件名")
}

fn export_error(message: &str) -> IpcError {
    IpcError::new(ErrorCode::ExportFailed, message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_exports_pdf_without_clobbering_existing_files() {
        let directory = tempfile::tempdir().unwrap();
        let destination = export_target(directory.path().join("笔记")).unwrap();
        assert_eq!(write_export(&destination, b"%PDF-1.7").unwrap(), "笔记.pdf");
        assert_eq!(
            write_export(&destination, b"overwrite").unwrap_err().code,
            ErrorCode::AlreadyExists
        );
        assert_eq!(std::fs::read(&destination).unwrap(), b"%PDF-1.7");
        for name in ["notes.md", "notes.html"] {
            assert_eq!(
                export_target(directory.path().join(name)).unwrap_err().code,
                ErrorCode::InvalidName
            );
        }
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "requires an interactive Windows session with WebView2"]
    fn renders_a_pdf_with_the_native_webview() {
        let mut context = tauri::generate_context!();
        context.config_mut().app.windows.clear();
        let (sender, receiver) = std::sync::mpsc::channel();
        let app = tauri::Builder::default().any_thread()
            .manage(pdf::Documents::default())
            .register_uri_scheme_protocol("paperexport", pdf::serve)
            .setup(move |app| {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let html = "<!doctype html><html><meta charset=utf-8><h1>PaperLei PDF</h1><p>导出内容</p></html>";
                    let result = pdf::render(handle.clone(), html.into()).await;
                    let _ = sender.send(result);
                    handle.exit(0);
                });
                Ok(())
            }).build(context).unwrap();
        app.run_return(|_, event| {
            if let tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } = event
            {
                api.prevent_exit();
            }
        });
        let bytes = receiver.try_recv().unwrap().unwrap();
        assert!(bytes.starts_with(b"%PDF-") && bytes.len() > 1000);
    }
}

#[cfg(windows)]
pub mod pdf {
    use super::export_error;
    use markdown_studio::documents::authorization::IpcError;
    use std::{
        collections::HashMap,
        path::Path,
        sync::{
            Mutex,
            atomic::{AtomicBool, Ordering},
            mpsc,
        },
        time::Duration,
    };
    use tauri::{
        AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, Wry, http,
        webview::{PageLoadEvent, PlatformWebview},
    };
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::{ICoreWebView2_7, ICoreWebView2Environment6},
        PrintToPdfCompletedHandler,
    };
    use windows_core::{HSTRING, Interface};

    #[derive(Default)]
    pub struct Documents(Mutex<HashMap<String, Vec<u8>>>);

    pub fn serve(
        context: tauri::UriSchemeContext<'_, Wry>,
        request: http::Request<Vec<u8>>,
    ) -> http::Response<Vec<u8>> {
        let documents = context.app_handle().state::<Documents>();
        let body = (request.method() == http::Method::GET && request.uri().path() == "/document")
            .then(|| {
                documents
                    .0
                    .lock()
                    .ok()?
                    .get(context.webview_label())
                    .cloned()
            })
            .flatten();
        http::Response::builder()
            .status(if body.is_some() { 200 } else { 404 })
            .header(http::header::CONTENT_TYPE, "text/html; charset=utf-8")
            .header(http::header::CONTENT_SECURITY_POLICY, "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
            .body(body.unwrap_or_default()).expect("valid PDF content response")
    }

    pub async fn render(app: AppHandle, html: String) -> Result<Vec<u8>, IpcError> {
        let temporary = tempfile::tempdir().map_err(|_| export_error("无法创建 PDF 临时目录"))?;
        let path = temporary.path().join("document.pdf");
        let label = format!("pdf-{}", uuid::Uuid::new_v4());
        let url: tauri::Url = "http://paperexport.localhost/document"
            .parse()
            .expect("valid export URL");
        let documents = app.state::<Documents>();
        documents
            .0
            .lock()
            .map_err(|_| export_error("PDF 导出服务不可用"))?
            .insert(label.clone(), html.into_bytes());
        let result = async {
            let (sender, receiver) = mpsc::channel();
            let started = AtomicBool::new(false);
            let print_path = path.clone();
            let window = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(url.clone()))
                .visible(false)
                .disable_javascript()
                .on_navigation(move |location| *location == url)
                .on_page_load(move |window, payload| {
                    if payload.event() != PageLoadEvent::Finished
                        || payload.url().path() != "/document"
                        || started.swap(true, Ordering::AcqRel)
                    {
                        return;
                    }
                    let completion = sender.clone();
                    let path = print_path.clone();
                    if window
                        .with_webview(move |platform| {
                            if print(platform, &path, completion.clone()).is_err() {
                                let _ = completion.send(false);
                            }
                        })
                        .is_err()
                    {
                        let _ = sender.send(false);
                    }
                })
                .build()
                .map_err(|_| export_error("无法创建 PDF 渲染窗口"))?;
            let printed = tauri::async_runtime::spawn_blocking(move || {
                receiver.recv_timeout(Duration::from_secs(45))
            })
            .await;
            let _ = window.destroy();
            match printed {
                Ok(Ok(true)) => {
                    let bytes =
                        std::fs::read(&path).map_err(|_| export_error("无法读取生成的 PDF"))?;
                    if !bytes.starts_with(b"%PDF-") {
                        return Err(export_error("生成的 PDF 格式无效"));
                    }
                    Ok(bytes)
                }
                Ok(Err(mpsc::RecvTimeoutError::Timeout)) => Err(export_error("生成 PDF 超时")),
                _ => Err(export_error("WebView2 未能生成 PDF")),
            }
        }
        .await;
        if let Ok(mut documents) = documents.0.lock() {
            documents.remove(&label);
        }
        result
    }

    fn print(
        platform: PlatformWebview,
        path: &Path,
        completion: mpsc::Sender<bool>,
    ) -> windows_core::Result<()> {
        let webview = unsafe { platform.controller().CoreWebView2()? };
        let printer: ICoreWebView2_7 = webview.cast()?;
        let environment: ICoreWebView2Environment6 = platform.environment().cast()?;
        let settings = unsafe { environment.CreatePrintSettings()? };
        let callback = PrintToPdfCompletedHandler::create(Box::new(move |status, success| {
            let _ = completion.send(status.is_ok() && success);
            Ok(())
        }));
        unsafe {
            settings.SetPageWidth(210.0 / 25.4)?;
            settings.SetPageHeight(297.0 / 25.4)?;
            settings.SetMarginTop(12.0 / 25.4)?;
            settings.SetMarginBottom(12.0 / 25.4)?;
            settings.SetMarginLeft(12.0 / 25.4)?;
            settings.SetMarginRight(12.0 / 25.4)?;
            settings.SetShouldPrintHeaderAndFooter(false)?;
            settings.SetShouldPrintBackgrounds(true)?;
            printer.PrintToPdf(&HSTRING::from(path.as_os_str()), &settings, &callback)
        }
    }
}
