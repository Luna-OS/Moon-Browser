#![windows_subsystem = "windows"]
// egui 0.37 deprecates Id::new for widget ids; these are fixed and unique.
#![allow(deprecated)]
//! Luma Setup – an installer in Luma's own look: the night sky of its new
//! tab page, its logo, glass cards and switches as in its settings. While Luma
//! installs, the moon waxes from a new moon to a full moon and Luma's mint
//! satellite travels once around its orbit; when the moon is full, a shooting
//! star crosses the sky.
//!
//! Luma itself starts it for its updates on Windows, so an update shows the
//! same moon instead of nothing: `--update <installer.exe> --dir <Luma's
//! folder> --from 0.1.68 --to 0.1.69`. It waits for Luma to quit, installs,
//! and opens Luma again.
//!
//! On macOS Luma starts it the same way, with the new app it downloaded and
//! checked: `--update <new Luma.app> --pid <Luma's process> --dir <Luma.app>`.
//! It waits for Luma to quit, puts the new app in place and opens it.
//!
//! Flags: `--lang de|en|es|fr`, `--silent` (no window; `--no-desktop` skips the
//! desktop shortcut), preview: `--screenshot out.png [--stage welcome|update|working|done|error|
//! updating|updated] [--progress 0.6]`.

mod install;
mod sky;
mod text;

use eframe::egui::{self, Align2, Color32, CornerRadius, FontId, Pos2, Rect, Sense, Stroke, Vec2};
use sky::*;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use text::{T, TEXTS};

#[derive(Clone, PartialEq)]
enum Stage {
    Welcome,
    Working,
    Done,
    Failed(String),
}

#[derive(Default)]
struct Job {
    progress: f32,
    result: Option<Result<(), String>>,
    /// What to open afterwards, when it isn't `dir` (macOS: the new app's name).
    launch: Option<PathBuf>,
}

struct Setup {
    stage: Stage,
    lang: usize,
    dir: PathBuf,
    existing: Option<install::Existing>,
    running: bool,
    desktop: bool,
    default_browser: bool,
    job: Arc<Mutex<Job>>,
    /// The moon's phase on screen (0 … 1): follows the real progress, never
    /// faster than a few seconds for the whole cycle, so it can be watched.
    shown: f32,
    work_started: f64,
    finished_at: Option<f64>,
    shot: Option<Shot>,
    /// Installing an update Luma downloaded (it started this setup).
    upd: Option<Upd>,
    autostart: bool,
    /// Set by the first `quit`: the window takes a few more frames to
    /// close, and each must not open Luma again (a second window).
    leaving: bool,
}

struct Upd {
    installer: PathBuf,
    /// macOS: the running Luma, which quits before its app is replaced.
    pid: Option<u32>,
    from: String,
    to: String,
}

struct Shot {
    path: PathBuf,
    frames: u32,
    requested: bool,
    done: Arc<std::sync::atomic::AtomicBool>,
    fixed_progress: Option<f32>,
}

fn arg(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

fn main() -> eframe::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let lang = arg(&args, "--lang")
        .and_then(|l| ["de", "en", "es", "fr"].iter().position(|c| *c == l.to_lowercase()))
        .unwrap_or_else(text::system_lang);
    let shot = arg(&args, "--screenshot").map(|p| Shot {
        path: PathBuf::from(p),
        frames: 0,
        requested: false,
        done: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        fixed_progress: arg(&args, "--progress").and_then(|v| v.parse().ok()),
    });
    let stage_arg = arg(&args, "--stage");

    let mut existing = install::existing();
    if shot.is_some() && stage_arg.as_deref() == Some("update") {
        existing = Some(install::Existing {
            dir: PathBuf::from(r"C:\Users\you\AppData\Local\Programs\Luma"),
            version: Some("0.1.67".into()),
        });
    }
    let mut upd = arg(&args, "--update").map(|i| Upd {
        installer: PathBuf::from(i),
        pid: arg(&args, "--pid").and_then(|p| p.parse().ok()),
        from: arg(&args, "--from").unwrap_or_default(),
        to: arg(&args, "--to").unwrap_or_else(|| install::VERSION.to_string()),
    });
    if shot.is_some() && matches!(stage_arg.as_deref(), Some("updating" | "updated")) {
        upd = Some(Upd {
            installer: PathBuf::new(),
            pid: None,
            from: "0.1.68".into(),
            to: "0.1.69".into(),
        });
    }
    let dir = match arg(&args, "--dir") {
        Some(d) => PathBuf::from(d),
        None => existing.as_ref().map(|e| e.dir.clone()).unwrap_or_else(install::default_dir),
    };

    // unattended: `--silent` installs without a window
    if args.iter().any(|a| a == "--silent") {
        if let Some(u) = &upd {
            let r = run_update(&u.installer, u.pid, &dir, &|_| {});
            install::launch(r.as_ref().unwrap_or(&dir));
            if r.is_ok() && u.pid.is_some() {
                install::remove_aside(&dir);
            }
            std::process::exit(if r.is_ok() { 0 } else { 1 });
        }
        let r = install::install(&dir, !args.iter().any(|a| a == "--no-desktop"), &|_| {});
        std::process::exit(match r {
            Ok(()) => 0,
            Err(install::Fail::Incomplete) => 2,
            Err(install::Fail::Other(e)) => {
                eprintln!("{e}");
                1
            }
        });
    }

    let stage = match stage_arg.as_deref() {
        Some("working" | "updating") => Stage::Working,
        Some("done" | "updated") => Stage::Done,
        _ if upd.is_some() => Stage::Working,
        Some("error") => Stage::Failed(format!("{}\nInstaller exit code 2", TEXTS[lang].failed)),
        _ => Stage::Welcome,
    };
    let shown = match (&stage, &shot) {
        (Stage::Done, _) => 1.0,
        (_, Some(s)) => s.fixed_progress.unwrap_or(0.0),
        _ => 0.0,
    };
    let icon = image::load_from_memory(include_bytes!("../../build/icons/64x64.png"))
        .map(|i| i.to_rgba8())
        .ok();
    let mut viewport = egui::ViewportBuilder::default()
        .with_title(if upd.is_some() { "Luma Update" } else { "Luma Setup" })
        .with_app_id("luma-setup")
        .with_inner_size([W, H])
        .with_resizable(false)
        .with_decorations(false)
        .with_transparent(true);
    if let Some(i) = icon {
        let (width, height) = i.dimensions();
        viewport = viewport.with_icon(Arc::new(egui::IconData {
            rgba: i.into_raw(),
            width,
            height,
        }));
    }
    let options = eframe::NativeOptions {
        viewport,
        centered: true,
        ..Default::default()
    };

    // previews made on Linux show a Windows-style folder
    let dir = if shot.is_some() && cfg!(not(windows)) {
        PathBuf::from(r"C:\Users\you\AppData\Local\Programs\Luma")
    } else {
        dir
    };
    let update = existing.is_some() || upd.is_some();
    let running = existing.is_some() && upd.is_none() && install::is_running();
    let autostart = upd.is_some() && shot.is_none();
    let swap_pid = upd.as_ref().and_then(|u| u.pid);
    let mac_old = (swap_pid.is_some() && shot.is_none()).then(|| dir.clone());
    let fallback = (upd.as_ref().map(|u| (u.installer.clone(), u.pid)), dir.clone(), lang, shot.is_some());
    let shown_window = eframe::run_native(
        "Luma Setup",
        options,
        Box::new(move |cc| {
            let mut v = egui::Visuals::dark();
            v.panel_fill = Color32::TRANSPARENT;
            v.window_fill = Color32::TRANSPARENT;
            cc.egui_ctx.set_visuals(v);
            load_fonts(&cc.egui_ctx);
            Ok(Box::new(Setup {
                stage,
                lang,
                dir,
                existing,
                running,
                desktop: !update || install::has_desktop_shortcut(),
                default_browser: !update,
                job: Arc::default(),
                shown,
                work_started: 0.0,
                finished_at: if shown >= 1.0 { Some(-0.35) } else { None },
                shot,
                upd,
                autostart,
                leaving: false,
            }))
        }),
    );
    // No window (a computer without OpenGL 2, such as some virtual
    // machines): the work is done all the same, only without the moon.
    if let (Err(e), (installer, dir, lang, false)) = (&shown_window, fallback) {
        eprintln!("No window: {e}");
        without_window(installer, &dir, lang);
        return Ok(());
    }
    // macOS: the old app goes once the new one is open (a no-op if the swap
    // didn't happen: then the old app was never moved aside)
    if let Some(old) = mac_old {
        install::remove_aside(&old);
    }
    shown_window
}

/// An update: Windows runs the downloaded installer, macOS swaps in the new
/// app once Luma (`pid`) has quit. Returns what to open afterwards.
fn run_update(installer: &std::path::Path, pid: Option<u32>, dir: &std::path::Path, progress: &dyn Fn(f32)) -> Result<PathBuf, install::Fail> {
    match pid {
        Some(pid) => install::swap_app(pid, dir, installer, progress),
        None => install::update(installer, dir, progress).map(|()| dir.to_path_buf()),
    }
}

fn without_window(update: Option<(PathBuf, Option<u32>)>, dir: &std::path::Path, lang: usize) {
    let tx = &TEXTS[lang];
    if let Some((installer, pid)) = update {
        let r = run_update(&installer, pid, dir, &|_| {});
        install::launch(r.as_ref().unwrap_or(&dir.to_path_buf()));
        if r.is_ok() && pid.is_some() {
            install::remove_aside(dir);
        }
        return;
    }
    match install::install(dir, true, &|_| {}) {
        Ok(()) => {
            rfd::MessageDialog::new()
                .set_title("Luma")
                .set_description(tx.done_sub)
                .set_level(rfd::MessageLevel::Info)
                .show();
            install::launch(dir);
        }
        Err(e) => {
            let msg = match e {
                install::Fail::Incomplete => tx.incomplete.to_string(),
                install::Fail::Other(m) => format!("{}\n{m}", tx.failed),
            };
            rfd::MessageDialog::new()
                .set_title("Luma")
                .set_description(msg)
                .set_level(rfd::MessageLevel::Error)
                .show();
        }
    }
}

impl Setup {
    fn t(&self) -> &'static T {
        &TEXTS[self.lang]
    }

    fn start(&mut self, now: f64) {
        *self.job.lock().unwrap() = Job::default();
        self.stage = Stage::Working;
        self.shown = 0.0;
        self.work_started = now;
        self.finished_at = None;
        let job = self.job.clone();
        let (dir, desktop, lang) = (self.dir.clone(), self.desktop, self.lang);
        let installer = self.upd.as_ref().map(|u| (u.installer.clone(), u.pid));
        let preview = self.shot.is_some();
        std::thread::spawn(move || {
            let p = job.clone();
            let progress = move |v: f32| p.lock().unwrap().progress = v;
            let r = match &installer {
                // a preview never moves apps around
                Some((i, Some(_))) if preview => install::update(i, &dir, &progress),
                Some((i, pid)) => run_update(i, *pid, &dir, &progress).map(|open| {
                    job.lock().unwrap().launch = Some(open);
                }),
                None => install::install(&dir, desktop, &progress),
            };
            let r = r.map_err(|e| match e {
                install::Fail::Incomplete => TEXTS[lang].incomplete.to_string(),
                install::Fail::Other(m) => format!("{}\n{m}", TEXTS[lang].failed),
            });
            job.lock().unwrap().result = Some(r);
        });
    }

    fn finish(&mut self, now: f64) {
        self.shown = 1.0;
        self.stage = Stage::Done;
        self.finished_at = Some(now);
        if self.default_browser && self.existing.is_none() && self.shot.is_none() {
            install::open_default_apps();
        }
    }

    fn quit(&mut self, ctx: &egui::Context) {
        if self.leaving {
            return;
        }
        self.leaving = true;
        // after an update, Luma always comes back (also when it failed: the
        // old version is still there, or the error is worth seeing in it)
        if self.upd.is_some() && self.shot.is_none() {
            let open = self.job.lock().unwrap().launch.clone();
            install::launch(open.as_ref().unwrap_or(&self.dir));
        }
        ctx.send_viewport_cmd(egui::ViewportCommand::Close);
    }

    fn version_line(&self) -> String {
        let tx = self.t();
        if let Some(u) = &self.upd {
            return if u.from.is_empty() {
                format!("{}  »  {}", tx.update_from, u.to)
            } else {
                format!("{}  {}  »  {}", tx.update_from, u.from, u.to)
            };
        }
        match self.existing.as_ref().and_then(|e| e.version.as_deref()) {
            Some(old) if old != install::VERSION => format!("{}  {old}  »  {}", tx.update_from, install::VERSION),
            _ => format!("{}  ·  v{}", tx.tagline, install::VERSION),
        }
    }

    fn button_label(&self) -> &'static str {
        let tx = self.t();
        match self.existing.as_ref().map(|e| e.version.as_deref()) {
            None => tx.install,
            Some(Some(v)) if v == install::VERSION => tx.reinstall,
            Some(_) => tx.update,
        }
    }
}

/// Luma's own font where the system has it (Segoe UI on Windows, as in the
/// browser), egui's font otherwise; "semi" is its semibold cut.
fn load_fonts(ctx: &egui::Context) {
    let win = std::env::var("WINDIR").unwrap_or_else(|_| r"C:\Windows".into());
    let regular = [format!(r"{win}\Fonts\segoeui.ttf"), "/usr/share/fonts/opentype/inter/Inter-Regular.otf".into()];
    let semi = [format!(r"{win}\Fonts\seguisb.ttf"), "/usr/share/fonts/opentype/inter/Inter-SemiBold.otf".into()];
    let read = |paths: &[String]| paths.iter().find_map(|p| std::fs::read(p).ok());
    let mut fonts = egui::FontDefinitions::default();
    let defaults = fonts.families.get(&egui::FontFamily::Proportional).cloned().unwrap_or_default();
    let mut semi_family = defaults.clone();
    if let Some(bytes) = read(&regular) {
        fonts.font_data.insert("luma".into(), Arc::new(egui::FontData::from_owned(bytes)));
        fonts.families.entry(egui::FontFamily::Proportional).or_default().insert(0, "luma".into());
        semi_family.insert(0, "luma".into());
    }
    if let Some(bytes) = read(&semi) {
        fonts.font_data.insert("luma-semi".into(), Arc::new(egui::FontData::from_owned(bytes)));
        semi_family.insert(0, "luma-semi".into());
    }
    fonts.families.insert(egui::FontFamily::Name("semi".into()), semi_family);
    ctx.set_fonts(fonts);
}

fn semi(size: f32) -> FontId {
    FontId::new(size, egui::FontFamily::Name("semi".into()))
}

const MOON_C: Pos2 = Pos2::new(CX, 150.0);
const MOON_R: f32 = 44.0;
const BUTTON_Y: f32 = 552.0;

impl eframe::App for Setup {
    fn clear_color(&self, _visuals: &egui::Visuals) -> [f32; 4] {
        [0.0; 4]
    }

    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let ctx = ui.ctx().clone();
        let now = ctx.input(|i| i.time);
        let t = now as f32;
        ctx.request_repaint();
        if self.autostart {
            self.autostart = false;
            self.start(now);
        }

        // ---- progress ----
        if self.stage == Stage::Working {
            if let Some(p) = self.shot.as_ref().and_then(|s| s.fixed_progress) {
                self.shown = p;
            } else {
                let (real, result) = {
                    let j = self.job.lock().unwrap();
                    (j.progress, j.result.clone())
                };
                // a full lunar cycle takes at least 3.2 s, however fast the disk is
                let paced = ((now - self.work_started) / 3.2) as f32;
                let target = if matches!(result, Some(Ok(()))) { paced.min(1.0) } else { real.min(paced) };
                self.shown += (target - self.shown) * 0.1;
                match result {
                    Some(Err(e)) => self.stage = Stage::Failed(e),
                    Some(Ok(())) if self.shown > 0.995 => self.finish(now),
                    _ => {}
                }
            }
        }

        let painter = ui.painter().clone();
        let bg = ui.interact(PAGE, egui::Id::new("drag"), Sense::click_and_drag());
        if bg.drag_started() {
            ctx.send_viewport_cmd(egui::ViewportCommand::StartDrag);
        }

        // ---- the page and its sky ----
        let pointer = ctx.input(|i| i.pointer.hover_pos());
        let parallax = pointer
            .map(|p| ((p - PAGE.center()) * 0.02).clamp(Vec2::splat(-5.0), Vec2::splat(5.0)))
            .unwrap_or(Vec2::ZERO);
        let phase = match self.stage {
            Stage::Welcome => 0.5 + 0.02 * (t * 0.9).sin(),
            _ => self.shown,
        };
        let failed = matches!(self.stage, Stage::Failed(_));
        draw_page(&painter, t, phase, parallax, failed);
        if let Some(f) = self.finished_at {
            draw_shooting_star(&painter, (now - f) as f32, 0);
        } else if self.stage == Stage::Welcome {
            // now and then a shooting star on the welcome screen, too
            let cycle = (t / 7.0).floor() as u32;
            draw_shooting_star(&painter, t - cycle as f32 * 7.0 - 2.5, cycle + 1);
        }

        // ---- the moon in Luma's orbit ----
        let moon_c = MOON_C + parallax * -0.5;
        let orbit = match self.stage {
            Stage::Welcome => None,
            Stage::Done => Some(1.0),
            _ => Some(self.shown),
        };
        if let Some(o) = orbit {
            draw_moon_orbit(&painter, moon_c, MOON_R, o, t, false);
        }
        draw_moon(&painter, moon_c, MOON_R, phase);
        if let Some(o) = orbit {
            draw_moon_orbit(&painter, moon_c, MOON_R, o, t, true);
        }
        if let Some(f) = self.finished_at {
            draw_full_moon_glow(&painter, moon_c, MOON_R, (now - f) as f32);
        }

        // ---- header: logo, name, languages, close ----
        let head_y = PAGE.min.y + 34.0;
        draw_logo(&painter, Rect::from_center_size(Pos2::new(PAGE.min.x + 36.0, head_y), Vec2::splat(30.0)));
        let name = if self.upd.is_some() { "Luma Update" } else { "Luma Setup" };
        painter.text(Pos2::new(PAGE.min.x + 60.0, head_y), Align2::LEFT_CENTER, name, semi(15.0), alpha(INK, 0.9));
        let close_c = Pos2::new(PAGE.max.x - 32.0, head_y);
        let seg = Rect::from_min_max(
            Pos2::new(close_c.x - 24.0 - 4.0 * 34.0 - 8.0, head_y - 15.0),
            Pos2::new(close_c.x - 24.0, head_y + 15.0),
        );
        painter.rect_filled(seg, CornerRadius::same(10), alpha(NIGHT_950, 0.5));
        painter.rect_stroke(seg, CornerRadius::same(10), Stroke::new(1.0, alpha(LAV_400, 0.18)), egui::StrokeKind::Inside);
        for (i, code) in text::LANGS.iter().enumerate() {
            let r = Rect::from_min_size(Pos2::new(seg.min.x + 4.0 + i as f32 * 34.0, seg.min.y + 3.0), Vec2::new(34.0, 24.0));
            let resp = ui
                .interact(r, egui::Id::new(("lang", i)), Sense::click())
                .on_hover_cursor(egui::CursorIcon::PointingHand);
            let selected = i == self.lang;
            if selected {
                painter.rect_filled(r, CornerRadius::same(7), alpha(LAV_400, 0.16));
                painter.rect_stroke(r, CornerRadius::same(7), Stroke::new(1.0, alpha(LAV_400, 0.3)), egui::StrokeKind::Inside);
            } else if resp.hovered() {
                painter.rect_filled(r, CornerRadius::same(7), alpha(LAV_400, 0.07));
            }
            let col = if selected { INK } else { MUTED };
            painter.text(r.center(), Align2::CENTER_CENTER, code.to_uppercase(), semi(11.5), col);
            if resp.clicked() && self.stage != Stage::Working {
                self.lang = i;
            }
        }
        let close = ui
            .interact(Rect::from_center_size(close_c, Vec2::splat(30.0)), egui::Id::new("close"), Sense::click())
            .on_hover_cursor(egui::CursorIcon::PointingHand);
        let working = self.stage == Stage::Working;
        if close.hovered() && !working {
            painter.circle_filled(close_c, 15.0, alpha(LAV_400, 0.12));
        }
        let x = 4.5;
        let xc = if working {
            alpha(FAINT, 0.4)
        } else if close.hovered() {
            INK
        } else {
            MUTED
        };
        painter.line_segment([close_c + Vec2::new(-x, -x), close_c + Vec2::new(x, x)], Stroke::new(1.5, xc));
        painter.line_segment([close_c + Vec2::new(-x, x), close_c + Vec2::new(x, -x)], Stroke::new(1.5, xc));
        let escape = ctx.input(|i| i.key_pressed(egui::Key::Escape));
        if (close.clicked() || escape) && !working {
            self.quit(&ctx);
        }
        let enter = ctx.input(|i| i.key_pressed(egui::Key::Enter));

        // ---- title and content ----
        let tx = self.t();
        let title_y = 244.0;
        let sub_y = 284.0;
        match self.stage.clone() {
            Stage::Welcome => {
                gradient_title(&painter, Pos2::new(CX, title_y), "Luma", 50.0);
                painter.text(
                    Pos2::new(CX, sub_y),
                    Align2::CENTER_CENTER,
                    self.version_line(),
                    FontId::proportional(14.0),
                    MUTED,
                );
                let left = PAGE.min.x + 44.0;
                let right = PAGE.max.x - 44.0;
                let mut rows: Vec<Row> = vec![Row::Toggle(tx.desktop, "desktop")];
                if self.existing.is_none() {
                    rows.push(Row::Toggle(tx.default_browser, "default"));
                    rows.push(Row::Folder);
                } else if self.running {
                    rows.push(Row::Note(tx.running));
                }
                let row_h = 54.0;
                let card = Rect::from_min_size(Pos2::new(left, 318.0), Vec2::new(right - left, row_h * rows.len() as f32));
                draw_card(&painter, card);
                for (i, row) in rows.iter().enumerate() {
                    let r = Rect::from_min_size(card.min + Vec2::new(0.0, row_h * i as f32), Vec2::new(card.width(), row_h));
                    if i > 0 {
                        painter.line_segment([r.left_top(), r.right_top()], Stroke::new(1.0, alpha(LAV_400, 0.12)));
                    }
                    match row {
                        Row::Toggle(label, "desktop") => toggle_row(ui, &painter, r, label, &mut self.desktop, "desktop"),
                        Row::Toggle(label, id) => toggle_row(ui, &painter, r, label, &mut self.default_browser, id),
                        Row::Note(s) => {
                            let g = painter.layout(s.to_string(), FontId::proportional(13.0), MUTED, r.width() - 40.0);
                            painter.galley(Pos2::new(r.min.x + 20.0, r.center().y - g.size().y / 2.0), g, MUTED);
                        }
                        Row::Folder => {
                            painter.text(
                                r.left_center() + Vec2::new(20.0, -9.0),
                                Align2::LEFT_CENTER,
                                tx.folder,
                                FontId::proportional(14.5),
                                INK,
                            );
                            let folder = shorten(&self.dir.display().to_string(), 44);
                            painter.text(
                                r.left_center() + Vec2::new(20.0, 10.0),
                                Align2::LEFT_CENTER,
                                folder,
                                FontId::proportional(12.0),
                                FAINT,
                            );
                            if chip(ui, &painter, Pos2::new(r.max.x - 20.0, r.center().y), tx.change, "change") {
                                let start = self.dir.parent().map(|p| p.to_path_buf()).unwrap_or_else(|| self.dir.clone());
                                if let Some(p) = rfd::FileDialog::new().set_directory(start).pick_folder() {
                                    self.dir = install::own_folder(p);
                                }
                            }
                        }
                    }
                }
                if big_button(ui, &painter, Pos2::new(CX, BUTTON_Y), self.button_label(), t, "go") || enter {
                    self.start(now);
                }
            }
            Stage::Working => {
                gradient_title(&painter, Pos2::new(CX, title_y), "Luma", 50.0);
                let idx = ((self.shown * 5.0) as usize).min(4);
                let pct = format!("{} %", (self.shown * 100.0).round() as i32);
                let a = painter.layout_no_wrap(tx.phases[idx].to_string(), FontId::proportional(14.0), LAV_300);
                let b = painter.layout_no_wrap(format!("  ·  {pct}"), FontId::proportional(14.0), MUTED);
                let x0 = CX - (a.size().x + b.size().x) / 2.0;
                let top = sub_y - a.size().y / 2.0;
                let aw = a.size().x;
                painter.galley(Pos2::new(x0, top), a, LAV_300);
                painter.galley(Pos2::new(x0 + aw, top), b, MUTED);
                if self.upd.is_some() {
                    painter.text(
                        Pos2::new(CX, sub_y + 24.0),
                        Align2::CENTER_CENTER,
                        self.version_line(),
                        FontId::proportional(12.5),
                        FAINT,
                    );
                }
                progress_bar(&painter, Rect::from_center_size(Pos2::new(CX, 352.0), Vec2::new(300.0, 6.0)), self.shown, t);
                // a tip every few seconds, fading in and out
                let since = (now - self.work_started) as f32;
                let slot = (since / 4.5) as usize;
                let k = since / 4.5 - slot as f32;
                let fade = (k * 5.0).min((1.0 - k) * 5.0).clamp(0.0, 1.0);
                let tip = tx.tips[(slot + self.lang) % tx.tips.len()];
                note_card(&painter, Pos2::new(CX, 440.0), tip, fade);
            }
            Stage::Done if self.upd.is_some() => {
                gradient_title(&painter, Pos2::new(CX, title_y), tx.done, 46.0);
                painter.text(Pos2::new(CX, sub_y), Align2::CENTER_CENTER, tx.restarting, FontId::proportional(14.0), MUTED);
                painter.text(
                    Pos2::new(CX, sub_y + 24.0),
                    Align2::CENTER_CENTER,
                    self.version_line(),
                    FontId::proportional(12.5),
                    FAINT,
                );
                progress_bar(&painter, Rect::from_center_size(Pos2::new(CX, 352.0), Vec2::new(300.0, 6.0)), 1.0, t);
                // Luma opens a moment after the moon is full
                if self.finished_at.is_some_and(|f| now - f > 1.9) && self.shot.is_none() {
                    self.quit(&ctx);
                }
            }
            Stage::Done => {
                gradient_title(&painter, Pos2::new(CX, title_y), tx.done, 46.0);
                let sub = if self.existing.is_some() { tx.updated_sub } else { tx.done_sub };
                painter.text(Pos2::new(CX, sub_y), Align2::CENTER_CENTER, sub, FontId::proportional(14.0), MUTED);
                if self.default_browser && self.existing.is_none() {
                    note_card(&painter, Pos2::new(CX, 370.0), tx.default_hint, 1.0);
                }
                if (big_button(ui, &painter, Pos2::new(CX, BUTTON_Y - 30.0), tx.open, t, "open") || enter) && !self.leaving {
                    if self.shot.is_none() && self.upd.is_none() {
                        install::launch(&self.dir);
                    }
                    self.quit(&ctx);
                }
                if text_link(ui, &painter, Pos2::new(CX, BUTTON_Y + 26.0), tx.close, "close2") {
                    self.quit(&ctx);
                }
            }
            Stage::Failed(msg) => {
                gradient_title(&painter, Pos2::new(CX, title_y), "Hm.", 46.0);
                let g = centered(&painter, &msg, 13.5, DANGER, 380.0);
                let h = g.size().y;
                let card = Rect::from_center_size(Pos2::new(CX, 300.0 + h / 2.0 + 14.0), Vec2::new(420.0, h + 28.0));
                draw_card(&painter, card);
                painter.galley(Pos2::new(CX, card.min.y + 14.0), g, DANGER);
                if big_button(ui, &painter, Pos2::new(CX, BUTTON_Y), tx.retry, t, "retry") || enter {
                    self.start(now);
                }
            }
        }

        self.screenshot(&ctx);
    }
}

enum Row {
    Toggle(&'static str, &'static str),
    Folder,
    Note(&'static str),
}

impl Setup {
    fn screenshot(&mut self, ctx: &egui::Context) {
        let Some(job) = &mut self.shot else { return };
        job.frames += 1;
        if job.frames >= 90 && !job.requested {
            job.requested = true;
            let (path, done) = (job.path.clone(), job.done.clone());
            ctx.request_screenshot(move |img| {
                let [w, h] = img.size;
                let mut buf = Vec::with_capacity(w * h * 4);
                for p in &img.pixels {
                    buf.extend_from_slice(&p.to_srgba_unmultiplied());
                }
                let _ = image::save_buffer(&path, &buf, w as u32, h as u32, image::ColorType::Rgba8);
                done.store(true, std::sync::atomic::Ordering::SeqCst);
            });
        }
        if job.done.load(std::sync::atomic::Ordering::SeqCst) {
            std::process::exit(0);
        }
    }
}

/// A title in moonlight, white fading into lavender – like the clock on
/// Luma's new tab page.
fn gradient_title(painter: &egui::Painter, c: Pos2, s: &str, size: f32) {
    let galley = painter.layout_no_wrap(s.to_string(), semi(size), Color32::WHITE);
    let pos = c - galley.size() / 2.0;
    let tex = painter.ctx().fonts(|f| f.font_image_size());
    let uv = Vec2::new(1.0 / tex[0] as f32, 1.0 / tex[1] as f32);
    let (x0, w) = (pos.x, galley.size().x.max(1.0));
    let mut mesh = egui::epaint::Mesh::with_texture(egui::TextureId::default());
    for row in &galley.rows {
        let base = mesh.vertices.len() as u32;
        let off = pos.to_vec2() + row.pos.to_vec2();
        for v in &row.visuals.mesh.vertices {
            let p = v.pos + off;
            let k = ((p.x - x0) / w).clamp(0.0, 1.0);
            let col = lerp_color(MOON_100, LAV_400, k * k * 0.9 + k * 0.1);
            let a = v.color.a() as f32 / 255.0;
            mesh.vertices.push(egui::epaint::Vertex {
                pos: p,
                uv: Pos2::new(v.uv.x * uv.x, v.uv.y * uv.y),
                color: alpha(col, a),
            });
        }
        mesh.indices.extend(row.visuals.mesh.indices.iter().map(|i| i + base));
    }
    painter.add(egui::Shape::mesh(mesh));
}

/// Wrapped text whose lines are centred on the position it is drawn at.
fn centered(painter: &egui::Painter, s: &str, size: f32, color: Color32, width: f32) -> Arc<egui::Galley> {
    let mut job = egui::text::LayoutJob::simple(s.to_string(), FontId::proportional(size), color, width);
    job.halign = egui::Align::Center;
    painter.layout_job(job)
}

/// A small crescent, like Luma's moon icon.
fn crescent(painter: &egui::Painter, c: Pos2, r: f32, color: Color32, bg: Color32) {
    painter.circle_filled(c, r, color);
    painter.circle_filled(c + Vec2::new(r * 0.5, -r * 0.4), r * 0.85, bg);
}

/// A rounded note with the moon icon, like the "Make default" card on the new tab page.
fn note_card(painter: &egui::Painter, c: Pos2, s: &str, fade: f32) {
    let g = painter.layout(s.to_string(), FontId::proportional(13.5), alpha(INK, 0.92 * fade), 360.0);
    let size = Vec2::new(g.size().x + 64.0, g.size().y.max(18.0) + 26.0);
    let r = Rect::from_center_size(c, size);
    painter.rect_filled(r, CornerRadius::same(14), alpha(Color32::from_rgb(30, 24, 70), 0.62 * fade.max(0.3)));
    painter.rect_stroke(r, CornerRadius::same(14), Stroke::new(1.0, alpha(LAV_400, 0.18)), egui::StrokeKind::Inside);
    crescent(
        painter,
        Pos2::new(r.min.x + 24.0, c.y),
        7.0,
        alpha(LAV_300, fade),
        Color32::from_rgb(25, 20, 56),
    );
    painter.galley(Pos2::new(r.min.x + 44.0, c.y - g.size().y / 2.0), g, INK);
}

/// A thin bar in Luma's orbit colours with the mint satellite at its head.
fn progress_bar(painter: &egui::Painter, r: Rect, k: f32, t: f32) {
    let k = k.clamp(0.0, 1.0);
    painter.rect_filled(r, CornerRadius::same(3), alpha(LAV_400, 0.12));
    let fill = Rect::from_min_size(r.min, Vec2::new(r.width() * k, r.height()));
    if fill.width() > 0.5 {
        let n = 48;
        for i in 0..n {
            let (a, b) = (i as f32 / n as f32, (i + 1) as f32 / n as f32);
            if a > k {
                break;
            }
            let seg = Rect::from_min_max(Pos2::new(r.min.x + r.width() * a, r.min.y), Pos2::new(r.min.x + r.width() * b.min(k), r.max.y));
            let cr = if i == 0 {
                CornerRadius { nw: 3, sw: 3, ne: 0, se: 0 }
            } else {
                CornerRadius::ZERO
            };
            painter.rect_filled(seg, cr, orbit_color(a));
        }
        let head = Pos2::new(fill.max.x, r.center().y);
        let pulse = 0.7 + 0.3 * (t * 4.0).sin();
        for i in 0..6 {
            painter.circle_filled(head, 3.0 + i as f32 * 2.0, alpha(MINT_400, 0.06 * pulse));
        }
        painter.circle_filled(head, 4.5, MINT_400);
    }
}

fn shorten(s: &str, max: usize) -> String {
    let n = s.chars().count();
    if n <= max {
        s.to_string()
    } else {
        format!("…{}", s.chars().skip(n - max + 1).collect::<String>())
    }
}

/// A settings row: the label on the left, Luma's switch on the right.
fn toggle_row(ui: &mut egui::Ui, painter: &egui::Painter, r: Rect, label: &str, on: &mut bool, id: &str) {
    let resp = ui
        .interact(r, egui::Id::new(id), Sense::click())
        .on_hover_cursor(egui::CursorIcon::PointingHand);
    if resp.clicked() {
        *on = !*on;
    }
    if resp.hovered() {
        painter.rect_filled(r.shrink(3.0), CornerRadius::same(12), alpha(LAV_400, 0.05));
    }
    painter.text(
        r.left_center() + Vec2::new(20.0, 0.0),
        Align2::LEFT_CENTER,
        label,
        FontId::proportional(14.5),
        INK,
    );
    let k = ui.ctx().animate_bool_with_time(egui::Id::new((id, "anim")), *on, 0.2);
    let sw = Rect::from_center_size(Pos2::new(r.max.x - 20.0 - 18.0, r.center().y), Vec2::new(36.0, 20.0));
    painter.rect_filled(sw, CornerRadius::same(10), lerp_color(alpha(LAV_400, 0.14), LAV_300, k));
    painter.rect_stroke(
        sw,
        CornerRadius::same(10),
        Stroke::new(1.0, alpha(LAV_400, 0.3 * (1.0 - k))),
        egui::StrokeKind::Inside,
    );
    let knob = Pos2::new(sw.min.x + 10.0 + 16.0 * k, sw.center().y);
    painter.circle_filled(knob, 7.0, lerp_color(Color32::from_rgb(170, 164, 190), NIGHT_900, k));
}

/// A small secondary button, like the segments in Luma's settings.
fn chip(ui: &mut egui::Ui, painter: &egui::Painter, right_center: Pos2, label: &str, id: &str) -> bool {
    let g = painter.layout_no_wrap(label.to_string(), FontId::proportional(13.0), INK);
    let r = Rect::from_min_max(
        Pos2::new(right_center.x - g.size().x - 28.0, right_center.y - 15.0),
        Pos2::new(right_center.x, right_center.y + 15.0),
    );
    let resp = ui
        .interact(r, egui::Id::new(id), Sense::click())
        .on_hover_cursor(egui::CursorIcon::PointingHand);
    painter.rect_filled(r, CornerRadius::same(9), alpha(LAV_400, if resp.hovered() { 0.2 } else { 0.1 }));
    painter.rect_stroke(r, CornerRadius::same(9), Stroke::new(1.0, alpha(LAV_400, 0.25)), egui::StrokeKind::Inside);
    painter.galley(r.center() - g.size() / 2.0, g, INK);
    resp.clicked()
}

/// The main button: Luma's lavender pill with a soft glow beneath it.
fn big_button(ui: &mut egui::Ui, painter: &egui::Painter, c: Pos2, label: &str, t: f32, id: &str) -> bool {
    let g = painter.layout_no_wrap(label.to_string(), semi(15.5), BUTTON_TEXT);
    let size = Vec2::new((g.size().x + 64.0).max(200.0), 46.0);
    let r = Rect::from_center_size(c, size);
    let resp = ui
        .interact(r, egui::Id::new(id), Sense::click())
        .on_hover_cursor(egui::CursorIcon::PointingHand);
    let hov = ui.ctx().animate_bool(egui::Id::new((id, "hover")), resp.hovered());
    let breathe = 0.5 + 0.5 * (t * 2.0).sin();
    for i in 0..10 {
        let e = 2.0 + i as f32 * 2.0;
        painter.rect_filled(
            r.expand(e).translate(Vec2::new(0.0, 6.0)),
            CornerRadius::same((23.0 + e) as u8),
            alpha(LAV_400, (0.015 + 0.012 * breathe + 0.025 * hov) * (1.0 - i as f32 / 10.0)),
        );
    }
    let r = r.expand(hov * 1.5);
    painter.rect_filled(r, CornerRadius::same(23), lerp_color(LAV_400, LAV_300, 0.35 + 0.65 * hov));
    let top = Rect::from_min_max(r.min + Vec2::new(14.0, 2.0), Pos2::new(r.max.x - 14.0, r.center().y));
    painter.rect_filled(top, CornerRadius::same(16), alpha(Color32::WHITE, 0.07 + 0.05 * hov));
    painter.galley(r.center() - g.size() / 2.0, g, BUTTON_TEXT);
    resp.clicked()
}

fn text_link(ui: &mut egui::Ui, painter: &egui::Painter, c: Pos2, label: &str, id: &str) -> bool {
    let g = painter.layout_no_wrap(label.to_string(), FontId::proportional(13.5), MUTED);
    let r = Rect::from_center_size(c, g.size());
    let resp = ui
        .interact(r.expand(6.0), egui::Id::new(id), Sense::click())
        .on_hover_cursor(egui::CursorIcon::PointingHand);
    let col = if resp.hovered() { INK } else { MUTED };
    painter.galley(r.min, g, col);
    if resp.hovered() {
        painter.line_segment([r.left_bottom(), r.right_bottom()], Stroke::new(1.0, col));
    }
    resp.clicked()
}
