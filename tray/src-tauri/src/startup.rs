//! Windows를 켤 때 저절로 실행. 기본은 켬이고, 사용자가 끈 것만 파일로 기억한다.
//! 값 이름이 제품 이름이라야 제거 프로그램(NSIS)이 함께 지운다.

use std::{fs, io, path::Path};
use winreg::{RegKey, enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE}};

const WINDOWS: &str = r"Software\Microsoft\Windows\CurrentVersion";

pub struct Startup<'a> {
    /// 레지스트리에서 `Run`과 `Explorer\StartupApproved\Run`이 있는 곳
    pub base: &'a str,
    pub name: &'a str,
    /// 사용자가 껐다는 표시 파일
    pub off: &'a Path,
}

impl<'a> Startup<'a> {
    pub fn new(name: &'a str, off: &'a Path) -> Self {
        Self { base: WINDOWS, name, off }
    }
    fn run(&self) -> io::Result<RegKey> {
        Ok(RegKey::predef(HKEY_CURRENT_USER).create_subkey(format!(r"{}\Run", self.base))?.0)
    }
    fn approved(&self) -> io::Result<RegKey> {
        RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(format!(r"{}\Explorer\StartupApproved\Run", self.base), KEY_READ | KEY_WRITE)
    }
    /// 작업 관리자나 설정에서 껐는지. 첫 바이트가 홀수면 꺼진 것이다
    fn blocked(&self) -> bool {
        self.approved().and_then(|k| k.get_raw_value(self.name)).is_ok_and(|v| v.bytes.first().is_some_and(|b| b & 1 == 1))
    }
    /// 켤 때마다 부른다. 끈 적이 없으면 등록하고, 지금 켜져 있는지 돌려준다
    pub fn init(&self, exe: &Path) -> io::Result<bool> {
        if self.off.exists() {
            return Ok(false);
        }
        self.run()?.set_value(self.name, &quoted(exe))?;
        Ok(!self.blocked())
    }
    pub fn set(&self, on: bool, exe: &Path) -> io::Result<()> {
        if on {
            self.run()?.set_value(self.name, &quoted(exe))?;
            if self.blocked() {
                self.approved()?.delete_value(self.name)?;
            }
            gone(fs::remove_file(self.off))
        } else {
            if let Some(dir) = self.off.parent() {
                fs::create_dir_all(dir)?;
            }
            fs::write(self.off, "")?;
            gone(self.run()?.delete_value(self.name))
        }
    }
}

/// 사용자 이름에 빈칸이 있어도 경로가 잘리지 않게 한다
fn quoted(exe: &Path) -> String {
    format!("\"{}\"", exe.display())
}
fn gone(r: io::Result<()>) -> io::Result<()> {
    r.or_else(|e| if e.kind() == io::ErrorKind::NotFound { Ok(()) } else { Err(e) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use winreg::{RegValue, enums::RegType};

    #[test]
    fn default_on_and_remembers_choice() {
        let base = format!(r"Software\MobiPartyTest-{}", std::process::id());
        let dir = std::env::temp_dir().join(format!("mobiparty-startup-{}", std::process::id()));
        let (off, exe) = (dir.join("startup-off"), Path::new(r"C:\Users\Hong Gildong\MobiParty\tray.exe"));
        let s = Startup { base: &base, name: "MobiParty", off: &off };
        let run = || s.run().unwrap().get_value::<String, _>("MobiParty").ok();

        assert!(s.init(exe).unwrap(), "처음에는 켜짐");
        assert_eq!(run().unwrap(), r#""C:\Users\Hong Gildong\MobiParty\tray.exe""#);

        s.set(false, exe).unwrap();
        s.set(false, exe).unwrap();
        assert!(!s.init(exe).unwrap(), "끈 것은 다시 켜지지 않음");
        assert_eq!(run(), None);

        s.set(true, exe).unwrap();
        assert!(s.init(exe).unwrap());

        // 작업 관리자에서 끈 것도 존중하고, 메뉴에서 켜면 풀린다
        let (k, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(format!(r"{base}\Explorer\StartupApproved\Run")).unwrap();
        k.set_raw_value("MobiParty", &RegValue { bytes: vec![3, 0, 0, 0].into(), vtype: RegType::REG_BINARY }).unwrap();
        assert!(!s.init(exe).unwrap());
        s.set(true, exe).unwrap();
        assert!(s.init(exe).unwrap());

        RegKey::predef(HKEY_CURRENT_USER).delete_subkey_all(&base).unwrap();
        fs::remove_dir_all(dir).unwrap();
    }
}
