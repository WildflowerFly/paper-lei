#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod export;
mod file_watch;
mod incoming_documents;
mod ipc;
use incoming_documents::{IncomingDocuments, open_dropped_documents, show_drag_preview};
use tauri::{DragDropEvent, Emitter, EventTarget, Manager, WindowEvent};

fn main() {
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder
        .manage(export::pdf::Documents::default())
        .register_uri_scheme_protocol("paperexport", export::pdf::serve);
    builder
        .manage(IncomingDocuments::new(std::env::args_os().skip(1)))
        .manage(std::sync::Mutex::new(
            file_watch::FileWatchRegistry::default(),
        ))
        .plugin(tauri_plugin_dialog::init())
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            let app = window.app_handle();
            let position = match event {
                WindowEvent::DragDrop(DragDropEvent::Enter { paths, position }) => {
                    show_drag_preview(app, paths);
                    position
                }
                WindowEvent::DragDrop(DragDropEvent::Over { position }) => position,
                WindowEvent::DragDrop(DragDropEvent::Leave) => {
                    show_drag_preview(app, &[]);
                    return;
                }
                WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => {
                    open_dropped_documents(app, paths);
                    return;
                }
                _ => return,
            };
            let _ = app.emit_to(EventTarget::webview("main"), "document-drag-position", position);
        })
        .setup(|app| {
            use markdown_studio::documents::authorization::AuthorizationRegistry;
            let registry = app.path().app_local_data_dir().map_or_else(
                |_| AuthorizationRegistry::default(),
                |path| AuthorizationRegistry::with_document_history(path.join("document-access-history.json")),
            );
            app.manage(std::sync::Mutex::new(registry));
            let config = app
                .config()
                .app
                .windows
                .iter()
                .find(|window| window.label == "main")
                .ok_or("缺少主窗口配置")?;
            tauri::WebviewWindowBuilder::from_config(app, config)?
                .on_web_resource_request(|request, response| {
                    let uri = request.uri();
                    let app_origin = matches!(
                        (uri.scheme_str(), uri.host()),
                        (Some("tauri"), Some("localhost"))
                            | (Some("http" | "https"), Some("tauri.localhost"))
                    );
                    if app_origin && uri.path() == "/diagram-renderer.html" {
                        response.headers_mut().insert(
                            tauri::http::header::CONTENT_SECURITY_POLICY,
                            tauri::http::HeaderValue::from_static(
                                "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
                            ),
                        );
                    }
                })
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ipc::inspect_authorized_entry,
            ipc::choose_and_open_documents,
            ipc::open_pending_documents,
            ipc::choose_and_open_folder,
            ipc::open_document_folder,
            ipc::list_folder,
            ipc::open_folder_document,
            ipc::open_document,
            ipc::reopen_remembered_document,
            ipc::read_latest_document,
            ipc::adopt_document_version,
            ipc::watch_document,
            ipc::unwatch_document,
            ipc::save_document,
            ipc::save_document_as,
            export::export_document
        ])
        .run(tauri::generate_context!())
        .expect("无法启动 PaperLei");
}
