fn main() {
    let attributes =
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "inspect_authorized_entry",
            "choose_and_open_documents",
            "open_pending_documents",
            "choose_and_open_folder",
            "open_document_folder",
            "list_folder",
            "open_folder_document",
            "open_document",
            "reopen_remembered_document",
            "read_latest_document",
            "adopt_document_version",
            "watch_document",
            "unwatch_document",
            "save_document",
            "save_document_as",
            "export_document",
        ]));
    tauri_build::try_build(attributes).expect("failed to build Tauri ACL");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        println!("cargo:rerun-if-changed=icons/icon.ico");
        let output = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
        let resource = if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
            "resource.lib"
        } else {
            "libresource.a"
        };
        let resource = output.join(resource);
        println!("cargo:rustc-link-arg-examples={}", resource.display());
        println!("cargo:rustc-link-arg-tests={}", resource.display());
    }
}
