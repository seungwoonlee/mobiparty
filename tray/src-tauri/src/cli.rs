//! 게임이 함께 주는 CLI를 찾고, 읽기 명령만 실행한다.
use std::{
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::mpsc,
    time::Duration,
};

const EXE: &str = "MabinogiMobile_CLI.exe";
const ALLOWED: [&str; 5] = ["get_my_info", "get_activity", "get_growth_guide", "get_quests", "get_current_environment"];
const LIMIT: Duration = Duration::from_secs(10);

pub fn allowed(cmd: &str) -> bool {
    ALLOWED.contains(&cmd)
}
pub fn is_cli(p: &Path) -> bool {
    p.file_name().is_some_and(|n| n.eq_ignore_ascii_case(EXE)) && p.is_file()
}
/// 직접 고른 곳, 기본 위치, 다른 드라이브 순으로 찾는다
pub fn find_cli(saved: Option<PathBuf>, drives: &[PathBuf]) -> Option<PathBuf> {
    saved.into_iter().chain(drives.iter().map(|d| d.join("Nexon").join("MabinogiMobile").join(EXE))).find(|p| is_cli(p))
}
pub fn drives() -> Vec<PathBuf> {
    ('C'..='Z').map(|c| PathBuf::from(format!("{c}:\\"))).collect()
}

pub fn run(cli: &Path, cmd: &str) -> Result<String, String> {
    if !allowed(cmd) {
        return Err("허용하지 않은 명령입니다.".into());
    }
    let mut c = Command::new(cli);
    c.arg(cmd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = c.spawn().map_err(|e| e.to_string())?;
    let mut out = child.stdout.take().expect("piped");
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = out.read_to_end(&mut buf);
        let _ = tx.send(buf);
    });
    // 게임이 멈추면 CLI도 답하지 않을 수 있다
    let Ok(buf) = rx.recv_timeout(LIMIT) else {
        let _ = child.kill();
        let _ = child.wait();
        return Err("게임이 답하지 않습니다.".into());
    };
    let code = child.wait().map_err(|e| e.to_string())?;
    if code.success() { Ok(String::from_utf8_lossy(&buf).into_owned()) } else { Err(format!("exit {:?}", code.code())) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn put(dir: &Path) -> PathBuf {
        let d = dir.join("Nexon").join("MabinogiMobile");
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join(EXE), b"").unwrap();
        d.join(EXE)
    }

    #[test]
    fn only_read_commands() {
        for bad in ["write_chat", "get_my_info x", "GET_MY_INFO", "", "get_my_info\n"] {
            assert!(run(Path::new("C:\\none.exe"), bad).unwrap_err().contains("허용"), "{bad}");
        }
        assert!(allowed("get_quests"));
    }

    #[test]
    fn finds_in_order() {
        let root = std::env::temp_dir().join(format!("mobiparty-cli-{}", std::process::id()));
        let (c, d, own) = (root.join("c"), root.join("d"), root.join("own"));
        for p in [&c, &d, &own] {
            fs::create_dir_all(p).unwrap();
        }
        let all = [c.clone(), d.clone()];
        assert_eq!(find_cli(None, &all), None);
        let on_d = put(&d);
        assert_eq!(find_cli(None, &all), Some(on_d));
        let on_c = put(&c);
        assert_eq!(find_cli(None, &all), Some(on_c.clone()));
        let picked = put(&own);
        assert_eq!(find_cli(Some(picked.clone()), &all), Some(picked));
        // 고른 곳이 없어졌거나 다른 파일이면 건너뛴다
        fs::write(own.join("other.exe"), b"").unwrap();
        assert_eq!(find_cli(Some(own.join("other.exe")), &all), Some(on_c.clone()));
        assert_eq!(find_cli(Some(own.join("gone").join(EXE)), &all), Some(on_c));
        fs::remove_dir_all(&root).unwrap();
    }
}
