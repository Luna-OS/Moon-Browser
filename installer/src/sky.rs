//! Drawing the night sky: the round window, stars, the moon in any phase,
//! the orbit that shows progress and the shooting star at the end.

use eframe::egui::{epaint::Mesh, Color32, CornerRadius, Painter, Pos2, Rect, Shape, Stroke, Vec2};
use std::f32::consts::{PI, TAU};

pub const W: f32 = 400.0;
pub const H: f32 = 640.0;
pub const CENTER: Pos2 = Pos2::new(200.0, 200.0);
/// The sky disc.
pub const R: f32 = 184.0;
pub const MOON_R: f32 = 64.0;
pub const PANEL: Rect = Rect {
    min: Pos2::new(36.0, 330.0),
    max: Pos2::new(364.0, 630.0),
};

// Luma's palette (src/renderer/theme/tokens.css).
pub const NIGHT_950: Color32 = Color32::from_rgb(11, 9, 32);
pub const NIGHT_900: Color32 = Color32::from_rgb(20, 16, 48);
pub const NIGHT_800: Color32 = Color32::from_rgb(29, 23, 66);
pub const MOON_100: Color32 = Color32::from_rgb(244, 241, 255);
pub const LAV_300: Color32 = Color32::from_rgb(214, 207, 253);
pub const LAV_400: Color32 = Color32::from_rgb(185, 174, 251);
pub const VIOLET: Color32 = Color32::from_rgb(127, 111, 224);
pub const LINE: Color32 = Color32::from_rgb(46, 38, 96);
pub const INK: Color32 = Color32::from_rgb(244, 241, 255);
pub const MUTED: Color32 = Color32::from_rgb(160, 152, 204);
pub const FAINT: Color32 = Color32::from_rgb(120, 112, 168);
pub const DANGER: Color32 = Color32::from_rgb(255, 128, 156);
pub const BUTTON_TEXT: Color32 = Color32::from_rgb(20, 16, 48);
const MOON_DARK: Color32 = Color32::from_rgb(24, 19, 56);

pub fn lerp_color(a: Color32, b: Color32, t: f32) -> Color32 {
    let t = t.clamp(0.0, 1.0);
    let m = |x: u8, y: u8| (x as f32 + (y as f32 - x as f32) * t).round() as u8;
    Color32::from_rgba_unmultiplied(m(a.r(), b.r()), m(a.g(), b.g()), m(a.b(), b.b()), m(a.a(), b.a()))
}

pub fn alpha(c: Color32, a: f32) -> Color32 {
    Color32::from_rgba_unmultiplied(c.r(), c.g(), c.b(), (a.clamp(0.0, 1.0) * 255.0) as u8)
}

/// Small deterministic pseudo-random numbers (0 … 1).
pub fn hash(i: u32) -> f32 {
    let mut x = i.wrapping_mul(747_796_405).wrapping_add(2_891_336_453);
    x = ((x >> ((x >> 28) + 4)) ^ x).wrapping_mul(277_803_737);
    ((x >> 22) ^ x) as f32 / u32::MAX as f32
}

fn smooth(x: f32) -> f32 {
    let x = x.clamp(0.0, 1.0);
    x * x * (3.0 - 2.0 * x)
}

/// The window's shape (sky disc and panel) with its stars.
pub fn draw_sky(p: &Painter, t: f32, phase: f32, parallax: Vec2, failed: bool) {
    let halo = if failed { DANGER } else { lerp_color(VIOLET, LAV_300, phase) };
    for i in 0..10 {
        let a = 0.035 * (1.0 - i as f32 / 10.0);
        p.circle_filled(CENTER, R + 1.0 + i as f32 * 1.6, alpha(halo, a));
        p.rect_filled(
            PANEL.expand(1.0 + i as f32 * 1.6),
            CornerRadius::same(34 + i * 2),
            alpha(Color32::BLACK, a * 2.0),
        );
    }
    p.rect_filled(PANEL, CornerRadius::same(34), NIGHT_950);
    for i in 0..40 {
        let k = i as f32 / 39.0;
        p.circle_filled(CENTER, R * (1.0 - k * 0.75), lerp_color(NIGHT_950, NIGHT_800, k.powf(1.6)));
    }
    // a faint band of the Milky Way across the disc
    for i in 0..60 {
        let k = i as f32 / 59.0;
        let c = CENTER + Vec2::new(-150.0 + 300.0 * k, 110.0 - 220.0 * k) + parallax * 0.4;
        if (c - CENTER).length() < R - 30.0 {
            p.circle_filled(c, 26.0 + 10.0 * hash(i + 500), alpha(VIOLET, 0.018));
        }
    }
    // stars: three depths that move a little with the pointer; the brighter
    // the moon, the paler they get
    for i in 0..130u32 {
        let ang = hash(i * 3) * TAU;
        let dist = (0.18 + 0.8 * hash(i * 3 + 1).sqrt()) * (R - 10.0);
        let depth = 0.3 + (i % 3) as f32 * 0.35;
        let pos = CENTER + Vec2::angled(ang) * dist + parallax * depth;
        if (pos - CENTER).length() > R - 6.0 {
            continue;
        }
        let tw = 0.55 + 0.45 * (t * (0.5 + hash(i * 3 + 2) * 2.2) + i as f32).sin();
        let vis = (1.0 - 0.45 * phase) * tw;
        let size = 0.45 + hash(i * 7) * 1.15;
        let col = if hash(i * 11) > 0.85 { LAV_300 } else { INK };
        p.circle_filled(pos, size, alpha(col, vis * 0.9));
        if size > 1.35 {
            // the brightest ones sparkle
            let s = 3.5 * tw;
            p.line_segment([pos - Vec2::X * s, pos + Vec2::X * s], Stroke::new(0.6, alpha(col, vis * 0.35)));
            p.line_segment([pos - Vec2::Y * s, pos + Vec2::Y * s], Stroke::new(0.6, alpha(col, vis * 0.35)));
        }
    }
}

/// Craters in the moon's own coordinates (x, y, radius; the disc is 1).
const CRATERS: [(f32, f32, f32); 7] = [
    (0.34, -0.3, 0.17),
    (-0.22, 0.3, 0.22),
    (0.12, 0.46, 0.1),
    (-0.4, -0.2, 0.13),
    (0.5, 0.16, 0.09),
    (-0.04, -0.52, 0.08),
    (0.2, 0.05, 0.07),
];

/// The moon at `phase` 0 (new) … 1 (full), lit from the right like a
/// waxing moon, with a soft terminator and craters on its lit side.
pub fn draw_moon(p: &Painter, c: Pos2, r: f32, phase: f32) {
    let phase = phase.clamp(0.0, 1.0);
    // glow, growing with the light
    let glow = phase * phase;
    if glow > 0.01 && r > 20.0 {
        for i in 0..16 {
            let k = i as f32 / 15.0;
            p.circle_filled(c, r + 3.0 + 44.0 * (1.0 - k), alpha(LAV_300, (0.004 + 0.016 * k) * glow));
        }
    }
    // the dark side, lit faintly by the earth
    p.circle_filled(c, r, MOON_DARK);
    p.circle_stroke(c, r, Stroke::new(1.0, alpha(LAV_400, 0.22)));
    if phase < 0.004 {
        return;
    }
    let k = (PI * phase).cos(); // 1 = new, 0 = half, -1 = full
    let feather = (r * 0.03).max(0.8);
    let shade = |x: f32, y: f32| {
        // brighter towards the upper right, cooler towards the lower left
        let u = ((x - c.x) - (y - c.y)) / (2.0 * r) * 0.5 + 0.5;
        lerp_color(LAV_300, MOON_100, u)
    };
    let mut m = Mesh::default();
    let n = if r > 20.0 { 72 } else { 24 };
    for i in 0..=n {
        let a = -PI / 2.0 + PI * i as f32 / n as f32;
        let (s, co) = (a.sin(), a.cos());
        let y = c.y + r * s;
        let xl = c.x + r * co;
        let xt = c.x + r * k * co;
        let edge = lerp_color(shade(xt, y), LAV_400, 0.45);
        m.colored_vertex(Pos2::new(c.x + (r + feather) * co, c.y + (r + feather) * s), Color32::TRANSPARENT);
        m.colored_vertex(Pos2::new(xl, y), shade(xl, y));
        m.colored_vertex(Pos2::new(xt, y), edge);
        m.colored_vertex(Pos2::new(xt - feather * 2.5, y), alpha(edge, 0.0));
        if i > 0 {
            let b = (i * 4) as u32;
            let a0 = b - 4;
            for j in 0..3 {
                m.add_triangle(a0 + j, a0 + j + 1, b + j);
                m.add_triangle(a0 + j + 1, b + j + 1, b + j);
            }
        }
    }
    p.add(Shape::mesh(m));
    if r > 20.0 {
        for (ux, uy, ur) in CRATERS.iter() {
            let term = k * (1.0 - uy * uy).max(0.0).sqrt();
            let vis = smooth((ux - term) / 0.18) * smooth((1.0 - (ux * ux + uy * uy).sqrt()) / 0.12);
            if vis <= 0.0 {
                continue;
            }
            let cp = c + Vec2::new(*ux, *uy) * r;
            let cr = ur * r;
            p.circle_filled(cp, cr, alpha(Color32::from_rgb(170, 160, 228), 0.32 * vis));
            p.circle_filled(
                cp + Vec2::new(cr * 0.18, -cr * 0.15),
                cr * 0.72,
                alpha(Color32::from_rgb(196, 188, 246), 0.3 * vis),
            );
        }
    }
}

/// A thin orbit around the moon; the arc shows how far the installation is,
/// with a small star riding at its head.
pub fn draw_orbit(p: &Painter, c: Pos2, progress: f32, t: f32) {
    let r = MOON_R + 22.0;
    p.circle_stroke(c, r, Stroke::new(1.2, alpha(LINE, 0.9)));
    let end = progress.clamp(0.0, 1.0) * TAU;
    let steps = (end / TAU * 120.0).ceil() as usize;
    if steps > 0 {
        let pts: Vec<Pos2> = (0..=steps).map(|i| c + Vec2::angled(-PI / 2.0 + end * i as f32 / steps as f32) * r).collect();
        for w in pts.windows(2).enumerate() {
            let k = w.0 as f32 / steps as f32;
            p.line_segment([w.1[0], w.1[1]], Stroke::new(2.0, alpha(LAV_300, 0.25 + 0.75 * k)));
        }
    }
    let head = c + Vec2::angled(-PI / 2.0 + end) * r;
    let pulse = 0.7 + 0.3 * (t * 5.0).sin();
    for i in 0..6 {
        p.circle_filled(head, 2.0 + i as f32 * 2.0, alpha(LAV_300, 0.08 * pulse));
    }
    p.circle_filled(head, 2.6, MOON_100);
}

/// Rings of light around the full moon, a moment after it is full.
pub fn draw_full_moon_glow(p: &Painter, c: Pos2, age: f32) {
    let ring = (age / 1.4).clamp(0.0, 1.0);
    if ring < 1.0 {
        p.circle_stroke(c, MOON_R + 6.0 + 90.0 * ring, Stroke::new(2.0, alpha(LAV_300, 0.5 * (1.0 - ring))));
    }
    let breathe = 0.5 + 0.5 * (age * 1.6).sin();
    for i in 0..3 {
        p.circle_stroke(
            c,
            MOON_R + 10.0 + i as f32 * 9.0,
            Stroke::new(1.0, alpha(LAV_300, (0.08 + 0.05 * breathe) / (i + 1) as f32)),
        );
    }
}

/// A shooting star `age` seconds into its flight; `seed` picks its path.
pub fn draw_shooting_star(p: &Painter, age: f32, seed: u32) {
    let dur = 0.95;
    if !(0.0..dur + 0.4).contains(&age) {
        return;
    }
    let (from, to) = if seed == 0 {
        (CENTER + Vec2::new(-140.0, -92.0), CENTER + Vec2::new(70.0, 30.0))
    } else {
        let a = PI * (0.12 + 0.2 * hash(seed * 13));
        let start = CENTER + Vec2::new(-60.0 + 140.0 * hash(seed * 17), -150.0 + 40.0 * hash(seed * 19));
        (start, start + Vec2::angled(a) * (150.0 + 40.0 * hash(seed * 23)))
    };
    let k = smooth(age / dur);
    let head = from + (to - from) * k;
    let fade = 1.0 - ((age - dur) / 0.4).clamp(0.0, 1.0);
    let tail = 70.0 * (1.0 - (k - 0.85).max(0.0) / 0.15 * 0.7);
    let dir = (to - from).normalized();
    for i in 0..14 {
        let a = i as f32 / 14.0;
        let b = (i + 1) as f32 / 14.0;
        let p0 = head - dir * tail * a;
        let p1 = head - dir * tail * b;
        if (p0 - CENTER).length() < R - 4.0 {
            p.line_segment([p0, p1], Stroke::new(2.2 * (1.0 - a), alpha(MOON_100, (1.0 - a) * 0.8 * fade)));
        }
    }
    if (head - CENTER).length() < R - 4.0 {
        p.circle_filled(head, 5.0, alpha(LAV_300, 0.25 * fade));
        p.circle_filled(head, 1.9, alpha(Color32::WHITE, fade));
    }
}
