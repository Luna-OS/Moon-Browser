//! Luma's version (from package.json) for the window, and, for Windows, the
//! icon, version info and a manifest: no administrator rights, sharp on
//! high-DPI screens.
use std::path::PathBuf;

fn main() {
    let root = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap()).join("..");
    let package = root.join("package.json");
    println!("cargo:rerun-if-changed={}", package.display());
    let json = std::fs::read_to_string(&package).expect("package.json");
    let version = json
        .lines()
        .find_map(|l| l.trim().strip_prefix("\"version\":"))
        .map(|v| v.trim().trim_end_matches(',').trim_matches('"').to_string())
        .expect("a version in package.json");
    println!("cargo:rustc-env=LUMA_VERSION={version}");

    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target_os != "windows" {
        return;
    }
    // An .ico made of the app's PNG icons (PNG entries: Windows Vista and later).
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    let sizes = [16u32, 24, 32, 48, 64, 128, 256];
    let pngs: Vec<Vec<u8>> = sizes
        .iter()
        .map(|s| std::fs::read(root.join(format!("build/icons/{s}x{s}.png"))).expect("build/icons"))
        .collect();
    let mut ico = vec![0u8, 0, 1, 0];
    ico.extend_from_slice(&(sizes.len() as u16).to_le_bytes());
    let mut offset = 6 + 16 * sizes.len() as u32;
    for (s, png) in sizes.iter().zip(&pngs) {
        let dim = if *s >= 256 { 0 } else { *s as u8 };
        ico.extend_from_slice(&[dim, dim, 0, 0, 1, 0, 32, 0]);
        ico.extend_from_slice(&(png.len() as u32).to_le_bytes());
        ico.extend_from_slice(&offset.to_le_bytes());
        offset += png.len() as u32;
    }
    for png in &pngs {
        ico.extend_from_slice(png);
    }
    let icon = out.join("setup.ico");
    std::fs::write(&icon, ico).unwrap();

    let mut res = winresource::WindowsResource::new();
    let target = std::env::var("TARGET").unwrap_or_default();
    if target.ends_with("-gnu") && !cfg!(windows) {
        res.set_toolkit_path("/usr/bin");
        res.set_windres_path("x86_64-w64-mingw32-windres");
        res.set_ar_path("x86_64-w64-mingw32-ar");
    }
    res.set_icon(icon.to_str().unwrap());
    res.set("FileDescription", "Luma Setup");
    res.set("ProductName", "Luma");
    res.set("CompanyName", "Luna-OS");
    res.set("LegalCopyright", "GPL-3.0-or-later");
    res.set("ProductVersion", &version);
    res.set_manifest(
        r#"<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
<trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges>
<requestedExecutionLevel level="asInvoker" uiAccess="false"/>
</requestedPrivileges></security></trustInfo>
<application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings>
<dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness>
</windowsSettings></application>
</assembly>"#,
    );
    res.compile().expect("Windows resources (icon, manifest)");
}
