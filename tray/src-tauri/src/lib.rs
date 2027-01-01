mod cli;
mod startup;

use std::{fs, path::PathBuf, time::Duration};
use tauri::{
    AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent, Wry,
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_window_state::StateFlags;

// 주소는 빌드할 때 넣는다. 배포판은 빠뜨리면 빌드가 실패한다. 초대코드는 공개되는 설치 파일에 넣지 않고 가입할 때 적는다.
#[cfg(debug_assertions)]
const SERVER: &str = match option_env!("MOBIPARTY_SERVER") { Some(s) => s, None => "http://localhost:8788" };
#[cfg(not(debug_assertions))]
const SERVER: &str = env!("MOBIPARTY_SERVER");
#[cfg(not(debug_assertions))]
const _: () = assert!(SERVER.len() > 8 && SERVER.as_bytes()[SERVER.len() - 1] != b'/', "MOBIPARTY_SERVER는 끝에 /가 없는 주소");

struct Rest(CheckMenuItem<Wry>);

fn text(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[tauri::command]
fn config() -> &'static str {
    SERVER
}

// ---- 인증: Windows 자격 증명 관리자

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new("MobiParty", SERVER).map_err(text)
}
/// 없는 것(None)과 읽지 못한 것(Err)을 나눈다. 섞이면 잠깐의 오류로 다시 가입하게 된다
#[tauri::command(async)]
fn token_get() -> Result<Option<String>, String> {
    match entry()?.get_password() {
        Ok(t) => Ok(Some(t)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(text(e)),
    }
}
#[tauri::command(async)]
fn token_set(t: String) -> Result<(), String> {
    entry()?.set_password(&t).map_err(text)
}
#[tauri::command(async)]
fn token_clear() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(text(e)),
    }
}

// ---- 게임 CLI

fn saved_at(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(text)?.join("cli.txt"))
}
#[tauri::command(async)]
fn run_cli(app: AppHandle, cmd: String) -> Result<String, String> {
    let saved = saved_at(&app).ok().and_then(|p| fs::read_to_string(p).ok()).map(PathBuf::from);
    cli::run(&cli::find_cli(saved, &cli::drives()).ok_or("no-cli")?, &cmd)
}
#[tauri::command(async)]
fn pick_cli(app: AppHandle) -> Result<String, String> {
    let Some(f) = app.dialog().file().add_filter("MabinogiMobile_CLI.exe", &["exe"]).blocking_pick_file() else {
        return Err("고르지 않았어요.".into());
    };
    let p = f.into_path().map_err(text)?;
    if !cli::is_cli(&p) {
        return Err("게임 폴더에 있는 MabinogiMobile_CLI.exe를 골라 주세요.".into());
    }
    let (at, s) = (saved_at(&app)?, p.to_string_lossy().into_owned());
    fs::create_dir_all(at.parent().expect("file in a folder")).map_err(text)?;
    fs::write(at, &s).map_err(text)?;
    Ok(s)
}

// ---- Windows를 켤 때 실행

fn with_startup<T>(app: &AppHandle, f: impl FnOnce(&startup::Startup, &std::path::Path) -> std::io::Result<T>) -> Result<T, String> {
    let off = app.path().app_config_dir().map_err(text)?.join("startup-off");
    let name = app.config().product_name.as_deref().unwrap_or("MobiParty");
    f(&startup::Startup::new(name, &off), &std::env::current_exe().map_err(text)?).map_err(text)
}

// ---- 창과 트레이

/// 창을 만드는 명령은 async여야 Windows에서 멈추지 않는다
#[tauri::command(async)]
fn open_board(app: AppHandle, ticket: String) -> Result<(), String> {
    if !ticket.chars().all(|c| c.is_ascii_alphanumeric() || "-_~".contains(c)) {
        return Err("입장권이 이상합니다.".into());
    }
    let url: Url = format!("{SERVER}/open#{ticket}").parse().map_err(text)?;
    let w = match app.get_webview_window("board") {
        Some(w) => {
            w.navigate(url).map_err(text)?;
            w
        }
        None => {
            let home = url.origin();
            WebviewWindowBuilder::new(&app, "board", WebviewUrl::External(url))
                .title("MobiParty - 전설 길드")
                .inner_size(430.0, 860.0)
                .min_inner_size(300.0, 360.0)
                .on_navigation(move |u| u.origin() == home)
                .build()
                .map_err(text)?
        }
    };
    let _ = w.unminimize();
    w.show().and_then(|()| w.set_focus()).map_err(text)
}
#[tauri::command]
fn show_rest(rest: tauri::State<Rest>, on: bool) -> Result<(), String> {
    rest.0.set_checked(on).map_err(text)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            let _ = app.emit_to("main", "menu", "board");
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION)
                .with_denylist(&["main"])
                .build(),
        )
        .invoke_handler(tauri::generate_handler![config, token_get, token_set, token_clear, run_cli, pick_cli, open_board, show_rest])
        .setup(|app| {
            let item = |id, label| MenuItem::with_id(app, id, label, true, None::<&str>);
            let (board, phone, logout, quit) = (item("board", "모집 화면 열기")?, item("phone", "기기 연결")?, item("logout", "이 PC에서 로그아웃")?, item("quit", "종료")?);
            let rest = CheckMenuItem::with_id(app, "rest", "오늘은 쉬기", true, false, None::<&str>)?;
            // 개발판은 등록하지 않는다
            let on = !cfg!(debug_assertions) && with_startup(app.handle(), |s, exe| s.init(exe)).unwrap_or(false);
            let boot = CheckMenuItem::with_id(app, "startup", "Windows 시작 시 실행", !cfg!(debug_assertions), on, None::<&str>)?;
            let line = PredefinedMenuItem::separator(app)?;
            TrayIconBuilder::with_id("main")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("MobiParty")
                .menu(&Menu::with_items(app, &[&board, &phone, &rest, &boot, &line, &logout, &quit])?)
                .show_menu_on_left_click(true)
                .on_menu_event(move |app, e| match e.id.as_ref() {
                    "quit" => app.exit(0),
                    "startup" => {
                        // 누르면 체크 표시는 이미 바뀌어 있다
                        let on = boot.is_checked().unwrap_or(false);
                        if let Err(e) = with_startup(app, |s, exe| s.set(on, exe)) {
                            let _ = boot.set_checked(!on);
                            app.dialog().message(format!("설정을 바꾸지 못했어요.\n{e}")).title("MobiParty").show(|_| {});
                        }
                    }
                    "logout" => {
                        let a = app.clone();
                        app.dialog()
                            .message("이 PC에서 로그아웃할까요?\n다시 쓰려면 길드장의 승인을 새로 받아야 해요.")
                            .title("MobiParty")
                            .buttons(MessageDialogButtons::OkCancelCustom("로그아웃".into(), "취소".into()))
                            .show(move |ok| {
                                if ok {
                                    let _ = a.emit_to("main", "menu", "logout");
                                }
                            });
                    }
                    id => {
                        let _ = app.emit_to("main", "menu", id);
                    }
                })
                .build(app)?;
            app.manage(Rest(rest));
            // 숨은 창의 타이머는 1분에 한 번까지 느려지므로 박자를 여기서 준다
            let app = app.handle().clone();
            std::thread::spawn(move || {
                loop {
                    std::thread::sleep(Duration::from_secs(5));
                    let _ = app.emit_to("main", "tick", ());
                }
            });
            Ok(())
        })
        .on_window_event(|w, e| {
            // 커넥터 창은 닫아도 트레이에 남는다. 끝내기는 메뉴의 종료
            if let (WindowEvent::CloseRequested { api, .. }, "main") = (e, w.label()) {
                let _ = w.hide();
                api.prevent_close();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
