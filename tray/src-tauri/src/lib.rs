use std::process::Command;
use tauri::{
    Manager, WindowEvent,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
};
use tauri_plugin_opener::OpenerExt;

const CLI: &str = r"C:\Nexon\MabinogiMobile\MabinogiMobile_CLI.exe";
// Fixed for the guild test. Change here when the public domain is ready.
const SERVER: &str = "http://localhost:8787";
const INVITE: &str = "";

#[tauri::command]
fn config() -> (String, String) {
    (SERVER.into(), INVITE.into())
}

/// Runs one CLI command (no body) and returns its stdout JSON text.
#[tauri::command]
fn run_cli(cmd: String) -> Result<String, String> {
    if !cmd.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err("bad command".into());
    }
    let mut c = Command::new(CLI);
    c.arg(&cmd);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = c.output().map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    match out.status.code() {
        Some(0) => Ok(text),
        code => Err(format!("exit {:?}: {}", code, text.trim())),
    }
}

fn show(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![run_cli, config])
        .setup(|app| {
            let web = MenuItem::with_id(app, "web", "모집 화면 열기", true, None::<&str>)?;
            let name = MenuItem::with_id(app, "name", "캐릭터 바꾸기", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit = MenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;
            TrayIconBuilder::with_id("main")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("MobiParty")
                .menu(&Menu::with_items(app, &[&web, &name, &sep, &quit])?)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "web" => {
                        let _ = app.opener().open_url(SERVER, None::<&str>);
                    }
                    "name" => show(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|w, e| {
            // close button hides to tray; quit via tray menu
            if let WindowEvent::CloseRequested { api, .. } = e {
                let _ = w.hide();
                api.prevent_close();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
