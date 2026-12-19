//! The work behind the window. The setup carries Luma's regular installer
//! (electron-builder's NSIS installer, the same one the updater downloads)
//! appended to its own file, and runs it silently: browser registration,
//! file types, the uninstaller and later updates all stay exactly as they are.
//!
//! The end of the setup file:
//!   [NSIS installer][its length: u64 LE][installed size: u64 LE]["LUMAPAY1"]
//! (scripts/pack-setup.mjs puts it there).

use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;
#[cfg(windows)]
use std::time::Instant;

pub const VERSION: &str = env!("LUMA_VERSION");
pub const EXE_NAME: &str = "moon-browser.exe";
const MAGIC: &[u8; 8] = b"LUMAPAY1";
const TRAILER: u64 = 24;
/// electron-builder's id for Luma (UUID v5 of the appId io.lunaos.moonbrowser).
const APP_GUID: &str = "6c53b5a8-bf4f-5297-972f-b6660a7c9d9a";

pub enum Fail {
    /// The setup file has no installer at its end (a broken download).
    Incomplete,
    Other(String),
}

impl From<std::io::Error> for Fail {
    fn from(e: std::io::Error) -> Self {
        Fail::Other(e.to_string())
    }
}

/// Luma as it is installed now.
#[derive(Clone)]
pub struct Existing {
    pub dir: PathBuf,
    pub version: Option<String>,
}

pub fn default_dir() -> PathBuf {
    dirs::data_local_dir().unwrap_or_else(|| PathBuf::from(".")).join("Programs").join("Luma")
}

/// Always a folder of Luma's own, so the uninstaller never removes anything else.
pub fn own_folder(picked: PathBuf) -> PathBuf {
    if picked.file_name().is_some_and(|n| n == "Luma") {
        picked
    } else {
        picked.join("Luma")
    }
}

/// Where electron-builder's installer put Luma last time, and which version.
pub fn existing() -> Option<Existing> {
    let dir = reg_value(&format!(r"HKCU\Software\{APP_GUID}"), "InstallLocation").map(PathBuf::from)?;
    if !dir.join(EXE_NAME).is_file() {
        return None;
    }
    let version = reg_value(
        &format!(r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\{APP_GUID}"),
        "DisplayVersion",
    );
    Some(Existing { dir, version })
}

pub fn has_desktop_shortcut() -> bool {
    dirs::desktop_dir().is_some_and(|d| d.join("Luma.lnk").is_file())
}

/// Luma is open right now (the installer closes it, and the setup says so first).
pub fn is_running() -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let out = std::process::Command::new("tasklist")
            .args(["/FI", &format!("IMAGENAME eq {EXE_NAME}"), "/NH"])
            .creation_flags(0x0800_0000)
            .output();
        if let Ok(o) = out {
            return String::from_utf8_lossy(&o.stdout).to_lowercase().contains(EXE_NAME);
        }
    }
    false
}

/// The installer at the end of this file: (offset, length, installed size).
fn payload(file: &mut File) -> Result<(u64, u64, u64), Fail> {
    let len = file.metadata()?.len();
    if len < TRAILER {
        return Err(Fail::Incomplete);
    }
    file.seek(SeekFrom::Start(len - TRAILER))?;
    let mut t = [0u8; TRAILER as usize];
    file.read_exact(&mut t)?;
    if &t[16..24] != MAGIC {
        return Err(Fail::Incomplete);
    }
    let size = u64::from_le_bytes(t[0..8].try_into().unwrap());
    let unpacked = u64::from_le_bytes(t[8..16].try_into().unwrap());
    if size == 0 || size > len - TRAILER {
        return Err(Fail::Incomplete);
    }
    Ok((len - TRAILER - size, size, unpacked))
}

/// Installs an update Luma has downloaded (electron-builder's installer, run
/// the way electron-updater runs it) into `dir`, where Luma is installed.
pub fn update(installer: &Path, dir: &Path, progress: &dyn Fn(f32)) -> Result<(), Fail> {
    if cfg!(not(windows)) {
        return simulate(progress);
    }
    if !installer.is_file() {
        return Err(Fail::Other(format!("{} is missing", installer.display())));
    }
    // the folder's size now is roughly what the new version needs
    let unpacked = folder_size(dir).max(1);
    progress(0.04);
    run(installer, dir, &["--updated"], unpacked, progress)
}

/// macOS: puts the new app (`new`, checked and unpacked by Luma, see
/// src/main/mac-update.ts) in place of the old one (`old`, the running
/// Luma.app) once Luma with process id `pid` has quit — the same steps as
/// mac-update.ts's SWAP_SCRIPT, so a failed move puts the old app back.
/// Returns the app to open: the new one, or the old one if it stayed.
pub fn swap_app(pid: u32, old: &Path, new: &Path, progress: &dyn Fn(f32)) -> Result<PathBuf, Fail> {
    progress(0.02);
    // 1. Luma quits (it saves its tabs first); at most a minute
    let started = std::time::Instant::now();
    while alive(pid) {
        if started.elapsed() > Duration::from_secs(60) {
            return Err(Fail::Other("Luma did not quit".into()));
        }
        std::thread::sleep(Duration::from_millis(200));
        let waited = started.elapsed().as_secs_f32();
        progress(0.02 + 0.2 * (1.0 - (-waited / 3.0).exp()));
    }
    if !new.join("Contents").is_dir() {
        return Err(Fail::Other(format!("{} is missing", new.display())));
    }
    progress(0.3);
    // 2. the new app keeps its own name ("Moon Browser.app" becomes
    // "Luma.app"), unless something else already has that name there
    let parent = old.parent().ok_or_else(|| Fail::Other("no folder".into()))?;
    let mut target = parent.join(new.file_name().ok_or_else(|| Fail::Other("no name".into()))?);
    if target != old && target.exists() {
        target = old.to_path_buf();
    }
    let aside = aside_of(old);
    if aside.exists() {
        std::fs::remove_dir_all(&aside)?;
    }
    if !mv(old, &aside) {
        return Err(Fail::Other(format!("Can't move {}", old.display())));
    }
    progress(0.55);
    if !mv(new, &target) {
        mv(&aside, old);
        return Err(Fail::Other(format!("Can't move the new Luma to {}", target.display())));
    }
    progress(0.85);
    // the download's quarantine mark would make macOS ask again
    let _ = std::process::Command::new("xattr").args(["-dr", "com.apple.quarantine"]).arg(&target).output();
    progress(1.0);
    Ok(target)
}

/// Where the old app waits while the new one moves in (removed afterwards).
pub fn aside_of(old: &Path) -> PathBuf {
    let mut s = old.as_os_str().to_owned();
    s.push(".moon-previous");
    PathBuf::from(s)
}

/// Removes the old app once the new one is open (thousands of files: nobody
/// should wait for that).
pub fn remove_aside(old: &Path) {
    let aside = aside_of(old);
    if aside.extension().is_some_and(|e| e == "moon-previous") {
        let _ = std::fs::remove_dir_all(aside);
    }
}

/// `mv`, which also moves between disks (the download lies in the temporary folder).
fn mv(from: &Path, to: &Path) -> bool {
    std::fs::rename(from, to).is_ok() || std::process::Command::new("mv").arg(from).arg(to).status().is_ok_and(|s| s.success())
}

fn alive(pid: u32) -> bool {
    std::process::Command::new("kill")
        .args(["-0", &pid.to_string()])
        .stderr(std::process::Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

/// Installs (or updates) Luma into `dir`. `progress` gets 0 … 1.
pub fn install(dir: &Path, desktop: bool, progress: &dyn Fn(f32)) -> Result<(), Fail> {
    let mut me = File::open(std::env::current_exe()?)?;
    let found = payload(&mut me);
    if cfg!(not(windows)) && matches!(found, Err(Fail::Incomplete)) {
        return simulate(progress);
    }
    let (offset, size, unpacked) = found?;

    // 1. the installer into a temporary file (the first 8 %)
    let tmp = std::env::temp_dir().join(format!("luma-{VERSION}-setup-{}.exe", std::process::id()));
    {
        me.seek(SeekFrom::Start(offset))?;
        let mut out = File::create(&tmp)?;
        let mut left = size;
        const CHUNK: u64 = 1 << 20;
        let mut buf = vec![0u8; CHUNK as usize];
        while left > 0 {
            let n = me.read(&mut buf[..left.min(CHUNK) as usize])?;
            if n == 0 {
                return Err(Fail::Incomplete);
            }
            out.write_all(&buf[..n])?;
            left -= n as u64;
            progress(0.08 * (1.0 - left as f32 / size as f32));
        }
    }
    let result = run(&tmp, dir, if desktop { &[] } else { &["--no-desktop-shortcut"] }, unpacked, progress);
    let _ = std::fs::remove_file(&tmp);
    result
}

#[cfg(windows)]
fn run(installer: &Path, dir: &Path, args: &[&str], unpacked: u64, progress: &dyn Fn(f32)) -> Result<(), Fail> {
    use std::os::windows::process::CommandExt;
    let mut cmd = std::process::Command::new(installer);
    cmd.args(args).arg("/S");
    // NSIS wants /D= last and without quotes, even with spaces in it
    cmd.raw_arg(format!("/D={}", dir.display()));
    let mut child = cmd.creation_flags(0x0800_0000).spawn()?;

    // 2. NSIS gives no progress of its own: the folder filling up is it. An
    // update first removes the old files, so the count starts once the
    // folder has emptied (or from the start for a new installation).
    let started = Instant::now();
    let mut low = folder_size(dir);
    let mut counting = low < unpacked / 3;
    let mut shown = 0.0f32;
    let status = loop {
        if let Some(s) = child.try_wait()? {
            break s;
        }
        std::thread::sleep(Duration::from_millis(250));
        let now = folder_size(dir);
        low = low.min(now);
        if !counting && low < unpacked / 3 {
            counting = true;
        }
        let by_size = if counting && unpacked > 0 {
            (now.saturating_sub(low)) as f32 / unpacked as f32
        } else {
            0.0
        };
        // time keeps it moving where the size can't tell (removing the old version)
        let by_time = 1.0 - (-started.elapsed().as_secs_f32() / 12.0).exp();
        shown = shown.max(by_size.min(1.0) * 0.97).max(by_time * 0.6);
        progress(0.08 + 0.9 * shown);
    };
    if !status.success() {
        return Err(Fail::Other(format!("Installer exit code {}", status.code().unwrap_or(-1))));
    }
    if !dir.join(EXE_NAME).is_file() {
        return Err(Fail::Other(format!("{EXE_NAME} is missing in {}", dir.display())));
    }
    progress(1.0);
    Ok(())
}

#[cfg(not(windows))]
fn run(_: &Path, _: &Path, _: &[&str], _: u64, progress: &dyn Fn(f32)) -> Result<(), Fail> {
    simulate(progress)
}

fn folder_size(dir: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    entries
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => folder_size(&e.path()),
            Ok(_) => e.metadata().map(|m| m.len()).unwrap_or(0),
            Err(_) => 0,
        })
        .sum()
}

pub fn launch(dir: &Path) {
    // macOS: Luma is an app bundle, opened the Mac way.
    if dir.extension().is_some_and(|e| e == "app") {
        let _ = std::process::Command::new("open").arg(dir).spawn();
        return;
    }
    let exe = dir.join(EXE_NAME);
    if exe.is_file() {
        let _ = std::process::Command::new(exe).current_dir(dir).spawn();
    }
}

/// Windows' Default apps page for Luma (Windows lets only the user switch it).
pub fn open_default_apps() {
    #[cfg(windows)]
    {
        let _ = std::process::Command::new("explorer.exe")
            .arg("ms-settings:defaultapps?registeredAppUser=Moon%20Browser")
            .spawn();
    }
}

fn reg_value(key: &str, name: &str) -> Option<String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let out = std::process::Command::new("reg")
            .args(["query", key, "/v", name])
            .creation_flags(0x0800_0000)
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        // "    InstallLocation    REG_SZ    C:\Users\…\Luma"
        let text = String::from_utf8_lossy(&out.stdout).to_string();
        return text
            .lines()
            .find(|l| l.trim_start().starts_with(name))
            .and_then(|l| l.split_once("REG_SZ"))
            .map(|(_, v)| v.trim().to_string())
            .filter(|v| !v.is_empty());
    }
    #[cfg(not(windows))]
    {
        let _ = (key, name);
        None
    }
}

/// Previews on Linux and macOS: nothing is written, the moon just fills.
fn simulate(progress: &dyn Fn(f32)) -> Result<(), Fail> {
    for i in 1..=40 {
        std::thread::sleep(Duration::from_millis(90));
        progress(i as f32 / 40.0);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_trailer() {
        let path = std::env::temp_dir().join(format!("luma-trailer-test-{}", std::process::id()));
        let mut data = b"SETUP-EXE".to_vec();
        data.extend_from_slice(b"NSIS!");
        data.extend_from_slice(&5u64.to_le_bytes());
        data.extend_from_slice(&1234u64.to_le_bytes());
        data.extend_from_slice(MAGIC);
        std::fs::write(&path, &data).unwrap();
        let mut f = File::open(&path).unwrap();
        let (off, len, unpacked) = payload(&mut f).ok().unwrap();
        assert_eq!((off, len, unpacked), (9, 5, 1234));
        std::fs::write(&path, b"no installer here at all, sorry").unwrap();
        assert!(matches!(payload(&mut File::open(&path).unwrap()), Err(Fail::Incomplete)));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn swaps_a_mac_app_once_luma_has_quit() {
        let base = std::env::temp_dir().join(format!("luma-swap-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let apps = base.join("Applications");
        let old = apps.join("Moon Browser.app");
        let new = base.join("tmp").join("Luma.app");
        std::fs::create_dir_all(old.join("Contents")).unwrap();
        std::fs::write(old.join("Contents/v"), "old").unwrap();
        std::fs::create_dir_all(new.join("Contents")).unwrap();
        std::fs::write(new.join("Contents/v"), "new").unwrap();
        // a process that quits soon stands in for Luma
        let mut luma = std::process::Command::new("sleep").arg("0.5").spawn().unwrap();
        let pid = luma.id();
        std::thread::spawn(move || luma.wait());
        let target = swap_app(pid, &old, &new, &|_| {}).ok().unwrap();
        assert_eq!(target, apps.join("Luma.app"));
        assert_eq!(std::fs::read_to_string(target.join("Contents/v")).unwrap(), "new");
        assert!(aside_of(&old).is_dir());
        remove_aside(&old);
        assert!(!aside_of(&old).exists() && !old.exists());
        // a missing new app leaves the old one where it is
        std::fs::create_dir_all(old.join("Contents")).unwrap();
        assert!(swap_app(999_999, &old, &new, &|_| {}).is_err());
        assert!(old.join("Contents").is_dir());
        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn keeps_its_own_folder() {
        assert_eq!(own_folder(PathBuf::from("/x/Luma")), PathBuf::from("/x/Luma"));
        assert_eq!(own_folder(PathBuf::from("/x/Apps")), PathBuf::from("/x/Apps/Luma"));
    }
}
