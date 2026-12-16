#![windows_subsystem = "windows"]
// egui 0.37 deprecates Id::new for widget ids; these are fixed and unique.
#![allow(deprecated)]
//! Luma Setup – a round, borderless installer drawn as the night sky.
//! While Luma installs, the moon waxes from a new moon to a full moon; when
//! it is full, a shooting star crosses the sky.
//!
//! Luma itself starts it for its updates on Windows, so an update shows the
//! same moon instead of nothing: `--update <installer.exe> --dir <Luma's
//! folder> --from 0.1.68 --to 0.1.69`. It waits for Luma to quit, installs,
//! and opens Luma again.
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
}

struct Upd {
    installer: PathBuf,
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
        from: arg(&args, "--from").unwrap_or_default(),
        to: arg(&args, "--to").unwrap_or_else(|| install::VERSION.to_string()),
    });
    if shot.is_some() && matches!(stage_arg.as_deref(), Some("updating" | "updated")) {
        upd = Some(Upd {
            installer: PathBuf::new(),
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
            let r = install::update(&u.installer, &dir, &|_| {});
            install::launch(&dir);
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
    let fallback = (upd.as_ref().map(|u| u.installer.clone()), dir.clone(), lang, shot.is_some());
    let shown_window = eframe::run_native(
        "Luma Setup",
        options,
        Box::new(move |cc| {
            let mut v = egui::Visuals::dark();
            v.panel_fill = Color32::TRANSPARENT;
            v.window_fill = Color32::TRANSPARENT;
            cc.egui_ctx.set_visuals(v);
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
    shown_window
}

fn without_window(update: Option<PathBuf>, dir: &std::path::Path, lang: usize) {
    let tx = &TEXTS[lang];
    if let Some(installer) = update {
        let _ = install::update(&installer, dir, &|_| {});
        install::launch(dir);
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
        let installer = self.upd.as_ref().map(|u| u.installer.clone());
        std::thread::spawn(move || {
            let p = job.clone();
            let progress = move |v: f32| p.lock().unwrap().progress = v;
            let r = match &installer {
                Some(i) => install::update(i, &dir, &progress),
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

    fn quit(&self, ctx: &egui::Context) {
        // after an update, Luma always comes back (also when it failed: the
        // old version is still there, or the error is worth seeing in it)
        if self.upd.is_some() && self.shot.is_none() {
            install::launch(&self.dir);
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
        let full = Rect::from_min_size(Pos2::ZERO, Vec2::new(W, H));
        let bg = ui.interact(full, egui::Id::new("drag"), Sense::click_and_drag());
        if bg.drag_started() {
            ctx.send_viewport_cmd(egui::ViewportCommand::StartDrag);
        }

        // ---- the sky ----
        let pointer = ctx.input(|i| i.pointer.hover_pos());
        let parallax = pointer
            .map(|p| ((p - CENTER) * 0.025).clamp(Vec2::splat(-5.0), Vec2::splat(5.0)))
            .unwrap_or(Vec2::ZERO);
        let phase = match self.stage {
            Stage::Welcome => 0.16 + 0.025 * (t * 0.9).sin(),
            _ => self.shown,
        };
        let failed = matches!(self.stage, Stage::Failed(_));
        draw_sky(&painter, t, phase, parallax, failed);

        let moon_c = CENTER + parallax * -0.6;
        draw_moon(&painter, moon_c, MOON_R, phase);
        if self.stage == Stage::Working {
            draw_orbit(&painter, moon_c, self.shown, t);
        }
        if let Some(f) = self.finished_at {
            draw_full_moon_glow(&painter, moon_c, (now - f) as f32);
            draw_shooting_star(&painter, (now - f) as f32, 0);
        } else if self.stage == Stage::Welcome {
            // now and then a shooting star on the welcome screen, too
            let cycle = (t / 7.0).floor() as u32;
            draw_shooting_star(&painter, t - cycle as f32 * 7.0 - 2.5, cycle + 1);
        }

        // ---- top: languages + close ----
        let mut lx = CENTER.x - 58.0;
        for (i, code) in text::LANGS.iter().enumerate() {
            let r = Rect::from_center_size(Pos2::new(lx, 38.0), Vec2::new(28.0, 18.0));
            let resp = ui
                .interact(r, egui::Id::new(("lang", i)), Sense::click())
                .on_hover_cursor(egui::CursorIcon::PointingHand);
            let col = if i == self.lang {
                LAV_300
            } else if resp.hovered() {
                INK
            } else {
                MUTED
            };
            painter.text(r.center(), Align2::CENTER_CENTER, *code, FontId::monospace(11.0), col);
            if i == self.lang {
                painter.line_segment(
                    [r.center_bottom() + Vec2::new(-6.0, 1.0), r.center_bottom() + Vec2::new(6.0, 1.0)],
                    Stroke::new(1.5, LAV_300),
                );
            }
            if resp.clicked() && self.stage != Stage::Working {
                self.lang = i;
            }
            lx += 39.0;
        }
        let close_c = Pos2::new(344.0, 58.0);
        let close = ui
            .interact(Rect::from_center_size(close_c, Vec2::splat(30.0)), egui::Id::new("close"), Sense::click())
            .on_hover_cursor(egui::CursorIcon::PointingHand);
        painter.circle_filled(close_c, 14.0, if close.hovered() { LINE } else { NIGHT_900 });
        painter.circle_stroke(close_c, 14.0, Stroke::new(1.0, LINE));
        let x = 4.5;
        let xc = if close.hovered() { INK } else { MUTED };
        painter.line_segment([close_c + Vec2::new(-x, -x), close_c + Vec2::new(x, x)], Stroke::new(1.6, xc));
        painter.line_segment([close_c + Vec2::new(-x, x), close_c + Vec2::new(x, -x)], Stroke::new(1.6, xc));
        let escape = ctx.input(|i| i.key_pressed(egui::Key::Escape));
        if (close.clicked() || escape) && self.stage != Stage::Working {
            self.quit(&ctx);
        }
        let enter = ctx.input(|i| i.key_pressed(egui::Key::Enter));

        // ---- panel ----
        let tx = self.t();
        let cx = CENTER.x;
        let mut y = 402.0;
        match self.stage.clone() {
            Stage::Welcome => {
                title_text(&painter, cx, y, "Luma", 38.0);
                y += 34.0;
                painter.text(Pos2::new(cx, y), Align2::CENTER_CENTER, self.version_line(), FontId::proportional(13.0), MUTED);
                y += 40.0;
                toggle(ui, &painter, y, tx.desktop, &mut self.desktop, "desktop");
                y += 34.0;
                if self.existing.is_none() {
                    toggle(ui, &painter, y, tx.default_browser, &mut self.default_browser, "default");
                    y += 34.0;
                    let folder = shorten(&self.dir.display().to_string(), 30);
                    let g = painter.layout_no_wrap(format!("{}  {}", tx.folder, folder), FontId::proportional(11.5), MUTED);
                    let lg = painter.layout_no_wrap(tx.change.to_string(), FontId::proportional(11.5), LAV_300);
                    let total_w = g.size().x + 10.0 + lg.size().x;
                    let x0 = cx - total_w / 2.0;
                    painter.galley(Pos2::new(x0, y - g.size().y / 2.0), g.clone(), MUTED);
                    let lr = Rect::from_min_size(Pos2::new(x0 + g.size().x + 10.0, y - lg.size().y / 2.0), lg.size());
                    let lresp = ui
                        .interact(lr.expand(4.0), egui::Id::new("change"), Sense::click())
                        .on_hover_cursor(egui::CursorIcon::PointingHand);
                    painter.galley(lr.min, lg, LAV_300);
                    if lresp.hovered() {
                        painter.line_segment([lr.left_bottom(), lr.right_bottom()], Stroke::new(1.0, LAV_300));
                    }
                    if lresp.clicked() {
                        let start = self.dir.parent().map(|p| p.to_path_buf()).unwrap_or_else(|| self.dir.clone());
                        if let Some(p) = rfd::FileDialog::new().set_directory(start).pick_folder() {
                            self.dir = install::own_folder(p);
                        }
                    }
                } else if self.running {
                    let g = centered(&painter, tx.running, 11.5, MUTED, 280.0);
                    painter.galley(Pos2::new(cx, y - 8.0), g, MUTED);
                }
                if big_button(ui, &painter, Pos2::new(cx, 588.0), self.button_label(), t, "go") || enter {
                    self.start(now);
                }
            }
            Stage::Working => {
                title_text(&painter, cx, y, "Luma", 38.0);
                y += 34.0;
                if self.upd.is_some() {
                    painter.text(
                        Pos2::new(cx, y - 64.0),
                        Align2::CENTER_CENTER,
                        self.version_line(),
                        FontId::proportional(11.5),
                        MUTED,
                    );
                }
                let idx = ((self.shown * 5.0) as usize).min(4);
                painter.text(Pos2::new(cx, y), Align2::CENTER_CENTER, tx.phases[idx], FontId::proportional(13.5), LAV_300);
                y += 30.0;
                painter.text(
                    Pos2::new(cx, y),
                    Align2::CENTER_CENTER,
                    format!("{:>3} %", (self.shown * 100.0).round() as i32),
                    FontId::monospace(12.0),
                    MUTED,
                );
                // a tip every few seconds, fading in and out
                let since = (now - self.work_started) as f32;
                let slot = (since / 4.5) as usize;
                let k = since / 4.5 - slot as f32;
                let fade = (k * 5.0).min((1.0 - k) * 5.0).clamp(0.0, 1.0);
                let tip = tx.tips[(slot + self.lang) % tx.tips.len()];
                let g = centered(&painter, tip, 13.0, alpha(INK, fade * 0.85), 270.0);
                let top = 540.0 - g.size().y / 2.0;
                painter.galley(Pos2::new(cx, top), g, INK);
                sparkle(&painter, Pos2::new(cx, top - 16.0), 5.0, alpha(LAV_400, fade));
            }
            Stage::Done if self.upd.is_some() => {
                title_text(&painter, cx, y, tx.done, 36.0);
                y += 34.0;
                painter.text(Pos2::new(cx, y), Align2::CENTER_CENTER, tx.restarting, FontId::proportional(13.0), MUTED);
                y += 26.0;
                painter.text(Pos2::new(cx, y), Align2::CENTER_CENTER, self.version_line(), FontId::proportional(11.5), FAINT);
                // Luma opens a moment after the moon is full
                if self.finished_at.is_some_and(|f| now - f > 1.9) && self.shot.is_none() {
                    self.quit(&ctx);
                }
            }
            Stage::Done => {
                title_text(&painter, cx, y, tx.done, 36.0);
                y += 34.0;
                let sub = if self.existing.is_some() { tx.updated_sub } else { tx.done_sub };
                painter.text(Pos2::new(cx, y), Align2::CENTER_CENTER, sub, FontId::proportional(13.0), MUTED);
                y += 26.0;
                if self.default_browser && self.existing.is_none() {
                    painter.text(Pos2::new(cx, y), Align2::CENTER_CENTER, tx.default_hint, FontId::proportional(11.5), FAINT);
                }
                if big_button(ui, &painter, Pos2::new(cx, 556.0), tx.open, t, "open") || enter {
                    if self.shot.is_none() {
                        install::launch(&self.dir);
                    }
                    self.quit(&ctx);
                }
                if text_link(ui, &painter, Pos2::new(cx, 604.0), tx.close, "close2") {
                    self.quit(&ctx);
                }
            }
            Stage::Failed(msg) => {
                title_text(&painter, cx, y, "Hm.", 36.0);
                y += 30.0;
                let g = centered(&painter, &msg, 13.0, DANGER, 280.0);
                let h = g.size().y;
                painter.galley(Pos2::new(cx, y), g, DANGER);
                y += h + 50.0;
                if big_button(ui, &painter, Pos2::new(cx, y.max(570.0)), tx.retry, t, "retry") || enter {
                    self.start(now);
                }
            }
        }

        self.screenshot(&ctx);
    }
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

fn title_text(painter: &egui::Painter, cx: f32, y: f32, s: &str, size: f32) {
    // a faint violet glow under the title
    painter.text(
        Pos2::new(cx, y + 2.0),
        Align2::CENTER_CENTER,
        s,
        FontId::proportional(size),
        alpha(VIOLET, 0.45),
    );
    painter.text(Pos2::new(cx, y), Align2::CENTER_CENTER, s, FontId::proportional(size), INK);
}

/// Wrapped text whose lines are centred on the position it is drawn at.
fn centered(painter: &egui::Painter, s: &str, size: f32, color: Color32, width: f32) -> Arc<egui::Galley> {
    let mut job = egui::text::LayoutJob::simple(s.to_string(), FontId::proportional(size), color, width);
    job.halign = egui::Align::Center;
    painter.layout_job(job)
}

/// A four-pointed star.
fn sparkle(painter: &egui::Painter, c: Pos2, r: f32, color: Color32) {
    let pts: Vec<Pos2> = (0..8)
        .map(|i| {
            let a = i as f32 * std::f32::consts::FRAC_PI_4 - std::f32::consts::FRAC_PI_2;
            c + Vec2::angled(a) * if i % 2 == 0 { r } else { r * 0.28 }
        })
        .collect();
    for i in (0..8).step_by(2) {
        painter.add(egui::Shape::convex_polygon(vec![c, pts[(i + 7) % 8], pts[i], pts[i + 1]], color, Stroke::NONE));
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

/// A switch with its label, centred as one row. Its knob is a little moon:
/// new when off, full when on.
fn toggle(ui: &mut egui::Ui, painter: &egui::Painter, y: f32, label: &str, on: &mut bool, id: &str) {
    let font = FontId::proportional(13.5);
    let g = painter.layout_no_wrap(label.to_string(), font, INK);
    let sw = Vec2::new(40.0, 22.0);
    let total = sw.x + 12.0 + g.size().x;
    let x0 = CENTER.x - total / 2.0;
    let sr = Rect::from_min_size(Pos2::new(x0, y - sw.y / 2.0), sw);
    let row = Rect::from_min_max(sr.min, Pos2::new(x0 + total, sr.max.y)).expand(4.0);
    let resp = ui
        .interact(row, egui::Id::new(id), Sense::click())
        .on_hover_cursor(egui::CursorIcon::PointingHand);
    if resp.clicked() {
        *on = !*on;
    }
    let k = ui.ctx().animate_bool_with_time(egui::Id::new((id, "anim")), *on, 0.35);
    painter.rect_filled(sr, CornerRadius::same(11), lerp_color(LINE, VIOLET, k));
    let knob = Pos2::new(sr.min.x + 11.0 + (sw.x - 22.0) * k, sr.center().y);
    if resp.hovered() {
        painter.circle_filled(knob, 10.5, alpha(LAV_300, 0.18));
    }
    draw_moon(painter, knob, 8.0, k);
    painter.galley(Pos2::new(sr.max.x + 12.0, y - g.size().y / 2.0), g, INK);
}

/// The main pill button: moonlight with a breathing glow.
fn big_button(ui: &mut egui::Ui, painter: &egui::Painter, c: Pos2, label: &str, t: f32, id: &str) -> bool {
    let size = Vec2::new(232.0, 48.0);
    let r = Rect::from_center_size(c, size);
    let resp = ui
        .interact(r, egui::Id::new(id), Sense::click())
        .on_hover_cursor(egui::CursorIcon::PointingHand);
    let hov = ui.ctx().animate_bool(egui::Id::new((id, "hover")), resp.hovered());
    let breathe = 0.5 + 0.5 * (t * 2.0).sin();
    for i in 0..10 {
        let g = 2.0 + i as f32 * 2.2;
        painter.rect_filled(
            r.expand(g),
            CornerRadius::same((24.0 + g) as u8),
            alpha(LAV_400, (0.02 + 0.014 * breathe + 0.03 * hov) * (1.0 - i as f32 / 10.0)),
        );
    }
    let r = r.expand(hov * 2.0);
    painter.rect_filled(r, CornerRadius::same(26), lerp_color(LAV_400, LAV_300, hov));
    // light on the upper half
    let top = Rect::from_min_max(r.min + Vec2::new(10.0, 3.0), Pos2::new(r.max.x - 10.0, r.center().y));
    painter.rect_filled(top, CornerRadius::same(18), alpha(Color32::WHITE, 0.18 + 0.08 * hov));
    painter.text(r.center(), Align2::CENTER_CENTER, label, FontId::proportional(17.0), BUTTON_TEXT);
    resp.clicked()
}

fn text_link(ui: &mut egui::Ui, painter: &egui::Painter, c: Pos2, label: &str, id: &str) -> bool {
    let g = painter.layout_no_wrap(label.to_string(), FontId::proportional(13.0), MUTED);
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
