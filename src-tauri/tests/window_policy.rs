use serde_json::{Value, json};

#[test]
fn startup_only_grants_the_main_window_its_declared_capability() {
    let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let capability: Value =
        serde_json::from_str(include_str!("../capabilities/main.json")).unwrap();
    assert_eq!(config["app"]["security"]["capabilities"], json!(["main"]));
    assert_eq!(capability["identifier"], "main");
    assert_eq!(capability["windows"], json!(["main"]));
    assert_eq!(
        capability["permissions"],
        json!([
            "allow-inspect-authorized-entry",
            "allow-choose-and-open-documents",
            "allow-open-pending-documents",
            "allow-choose-and-open-folder",
            "allow-open-document-folder",
            "allow-list-folder",
            "allow-open-folder-document",
            "allow-open-document",
            "allow-reopen-remembered-document",
            "allow-read-latest-document",
            "allow-adopt-document-version",
            "allow-watch-document",
            "allow-unwatch-document",
            "allow-save-document",
            "allow-save-document-as",
            "allow-export-document",
            "core:window:allow-set-theme",
            "core:window:allow-destroy",
            "core:event:allow-listen",
            "core:event:allow-unlisten",
            "dialog:allow-open",
            "dialog:allow-save"
        ])
    );
    assert!(capability.get("remote").is_none());
    let manifest = include_str!("../build.rs");
    assert!(manifest.contains("inspect_authorized_entry"));
    assert!(manifest.contains("choose_and_open_documents"));
    assert!(manifest.contains("open_pending_documents"));
    assert!(manifest.contains("choose_and_open_folder"));
    assert!(manifest.contains("open_document_folder"));
    assert!(manifest.contains("list_folder"));
    assert!(manifest.contains("open_folder_document"));
    assert!(manifest.contains("open_document"));
    assert!(manifest.contains("reopen_remembered_document"));
    assert!(manifest.contains("read_latest_document"));
    assert!(manifest.contains("adopt_document_version"));
    assert!(manifest.contains("watch_document"));
    assert!(manifest.contains("unwatch_document"));
    assert!(manifest.contains("save_document"));
    assert!(manifest.contains("save_document_as"));
    assert!(manifest.contains("export_document"));
}

#[test]
fn the_installer_associates_both_markdown_extensions() {
    let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    assert_eq!(
        config["bundle"]["fileAssociations"][0]["ext"],
        json!(["md", "markdown"])
    );
}
