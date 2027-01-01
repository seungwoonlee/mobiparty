fn main() {
    println!("cargo:rerun-if-env-changed=MOBIPARTY_SERVER");
    println!("cargo:rerun-if-env-changed=MOBIPARTY_INVITE");
    // 여기 적은 명령은 capabilities에서 허락한 창만 쓸 수 있다. 모집 화면 창에는 주지 않는다.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
        "config", "token_get", "token_set", "token_clear", "run_cli", "pick_cli", "open_board", "show_rest",
    ])))
    .expect("tauri build");
}
