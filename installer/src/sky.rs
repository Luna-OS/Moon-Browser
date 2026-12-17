//! Drawing Luma's look: the page with its night sky (as on the new tab page),
//! Luma's logo, the moon in any phase, glass cards, the progress bar with
//! Luma's orbit colours and the shooting star at the end.

use eframe::egui::{self, epaint::Mesh, Color32, CornerRadius, Painter, Pos2, Rect, Shape, Stroke, Vec2};
use std::f32::consts::{PI, TAU};

/// The window; the page sits inside it with room for its shadow.
pub const W: f32 = 560.0;
pub const H: f32 = 620.0;
pub const PAGE: Rect = Rect {
    min: Pos2::new(12.0, 12.0),
    max: Pos2::new(W - 12.0, H - 12.0),
};
pub const PAGE_R: f32 = 20.0;
pub const CX: f32 = W / 2.0;

// Luma's palette (src/renderer/theme/tokens.css).
pub const NIGHT_950: Color32 = Color32::from_rgb(11, 9, 32);
pub const NIGHT_900: Color32 = Color32::from_rgb(20, 16, 48);
pub const NIGHT_800: Color32 = Color32::from_rgb(29, 23, 66);
pub const MOON_100: Color32 = Color32::from_rgb(244, 241, 255);
pub const LAV_300: Color32 = Color32::from_rgb(214, 207, 253);
pub const LAV_400: Color32 = Color32::from_rgb(185, 174, 251);
pub const MINT_400: Color32 = Color32::from_rgb(127, 227, 198);
pub const SKY_300: Color32 = Color32::from_rgb(154, 215, 245);
pub const CREAM: Color32 = Color32::from_rgb(251, 247, 240);
/// Text: cream, and cream at 62 % / 50 % on the night background.
pub const INK: Color32 = CREAM;
pub const MUTED: Color32 = Color32::from_rgb(162, 156, 168);
pub const FAINT: Color32 = Color32::from_rgb(131, 126, 144);
pub const DANGER: Color32 = Color32::from_rgb(255, 138, 160);
pub const BUTTON_TEXT: Color32 = Color32::from_rgb(20, 16, 48);
const MOON_DARK: Color32 = Color32::from_rgb(30, 24, 64);

pub fn lerp_color(a: Color32, b: Color32, t: f32) -> Color32 {
    let t = t.clamp(0.0, 1.0);
    let m = |x: u8, y: u8| (x as f32 + (y as f32 - x as f32) * t).round() as u8;
    Color32::from_rgba_unmultiplied(m(a.r(), b.r()), m(a.g(), b.g()), m(a.b(), b.b()), m(a.a(), b.a()))
}

pub fn alpha(c: Color32, a: f32) -> Color32 {
    Color32::from_rgba_unmultiplied(c.r(), c.g(), c.b(), (a.clamp(0.0, 1.0) * 255.0) as u8)
}

/// Luma's orbit gradient: sky, lavender, mint.
pub fn orbit_color(k: f32) -> Color32 {
    if k < 0.5 {
        lerp_color(SKY_300, LAV_300, k * 2.0)
    } else {
        lerp_color(LAV_300, MINT_400, k * 2.0 - 1.0)
    }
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

/// A rounded rectangle whose colour is given per point, as a fine mesh.
pub fn rounded_mesh(p: &Painter, r: Rect, radius: f32, color: impl Fn(Pos2) -> Color32) {
    let (ny, nx) = (72u32, 28u32);
    let mut m = Mesh::default();
    for j in 0..=ny {
        let y = r.min.y + r.height() * j as f32 / ny as f32;
        let dy = if y < r.min.y + radius {
            r.min.y + radius - y
        } else if y > r.max.y - radius {
            y - (r.max.y - radius)
        } else {
            0.0
        };
        let inset = radius - (radius * radius - dy * dy).max(0.0).sqrt();
        let (x0, x1) = (r.min.x + inset, r.max.x - inset);
        for i in 0..=nx {
            let pos = Pos2::new(x0 + (x1 - x0) * i as f32 / nx as f32, y);
            m.colored_vertex(pos, color(pos));
        }
        if j > 0 {
            let (a, b) = ((j - 1) * (nx + 1), j * (nx + 1));
            for i in 0..nx {
                m.add_triangle(a + i, a + i + 1, b + i);
                m.add_triangle(a + i + 1, b + i + 1, b + i);
            }
        }
    }
    p.add(Shape::mesh(m));
}

/// The page: a soft shadow, the night gradient with a violet glow at the top
/// (as on the new tab page), a field of quiet stars, a fine lavender border.
pub fn draw_page(p: &Painter, t: f32, phase: f32, parallax: Vec2, failed: bool) {
    for i in 0..10 {
        let a = 0.05 * (1.0 - i as f32 / 10.0);
        p.rect_filled(
            PAGE.expand(1.0 + i as f32 * 1.1),
            CornerRadius::same(PAGE_R as u8 + i),
            alpha(Color32::BLACK, a),
        );
    }
    let glow = if failed {
        Color32::from_rgb(110, 40, 80)
    } else {
        Color32::from_rgb(52, 40, 112)
    };
    let lit = 0.35 + 0.65 * phase;
    rounded_mesh(p, PAGE, PAGE_R, |q| {
        let v = (q.y - PAGE.min.y) / PAGE.height();
        let mut c = lerp_color(NIGHT_800, NIGHT_950, smooth(v * 1.5));
        // the violet glow of the upper corners, brighter as the moon fills
        let tl = ((q - PAGE.min).length() / 300.0).min(1.0);
        let tr = ((q - PAGE.right_top()).length() / 340.0).min(1.0);
        c = lerp_color(c, glow, (1.0 - tl).powi(2) * 0.75 * lit);
        c = lerp_color(c, glow, (1.0 - tr).powi(2) * 0.55 * lit);
        // a breath of mint along the bottom
        let b = ((PAGE.max.y - q.y) / 140.0).clamp(0.0, 1.0);
        lerp_color(c, Color32::from_rgb(14, 30, 40), (1.0 - b) * 0.35)
    });
    // stars on a jittered grid, like the new tab page
    let (cols, rows) = (9u32, 10u32);
    for j in 0..rows {
        for i in 0..cols {
            let n = j * cols + i;
            let cell = Vec2::new(PAGE.width() / cols as f32, PAGE.height() / rows as f32);
            let depth = 0.3 + (n % 3) as f32 * 0.35;
            let pos = PAGE.min
                + Vec2::new(
                    (i as f32 + 0.15 + 0.7 * hash(n * 5)) * cell.x,
                    (j as f32 + 0.15 + 0.7 * hash(n * 5 + 1)) * cell.y,
                )
                + parallax * depth;
            if !PAGE.shrink(8.0).contains(pos) {
                continue;
            }
            let tw = 0.6 + 0.4 * (t * (0.4 + hash(n * 5 + 2) * 1.6) + n as f32).sin();
            let size = 0.7 + hash(n * 7) * 0.9;
            let col = if hash(n * 11) > 0.8 { LAV_300 } else { CREAM };
            p.circle_filled(pos, size, alpha(col, 0.42 * tw));
        }
    }
    p.rect_stroke(
        PAGE,
        CornerRadius::same(PAGE_R as u8),
        Stroke::new(1.0, alpha(LAV_400, 0.2)),
        egui::StrokeKind::Inside,
    );
}

/// A glass card as in Luma's settings.
pub fn draw_card(p: &Painter, r: Rect) {
    p.rect_filled(r, CornerRadius::same(16), alpha(Color32::from_rgb(30, 24, 70), 0.62));
    p.rect_stroke(r, CornerRadius::same(16), Stroke::new(1.0, alpha(LAV_400, 0.18)), egui::StrokeKind::Inside);
}

/// Luma's logo: the rounded night tile, the crescent, the tilted orbit
/// (sky, lavender, mint) whose front half passes in front of the moon, and the
/// mint satellite. `r` is the tile.
pub fn draw_logo(p: &Painter, r: Rect) {
    let s = r.width() / 480.0;
    let at = |x: f32, y: f32| r.min + Vec2::new(x - 16.0, y - 16.0) * s;
    let tile = |q: Pos2| lerp_color(Color32::from_rgb(42, 32, 96), NIGHT_950, (q.y - r.min.y) / r.height());
    rounded_mesh(p, r, 112.0 * s, tile);
    p.rect_stroke(
        r,
        CornerRadius::same((112.0 * s) as u8),
        Stroke::new(1.0, alpha(LAV_400, 0.3)),
        egui::StrokeKind::Inside,
    );
    let orbit = |front: bool| {
        let n = 96;
        let (c, rot) = (at(256.0, 262.0), -18f32.to_radians());
        let pts: Vec<(Pos2, f32)> = (0..=n)
            .map(|i| {
                let a = TAU * i as f32 / n as f32;
                let (x, y) = (196.0 * a.cos(), 62.0 * a.sin());
                let v = Vec2::new(x * rot.cos() - y * rot.sin(), x * rot.sin() + y * rot.cos()) * s;
                (c + v, (x + 196.0) / 392.0)
            })
            .collect();
        for w in pts.windows(2) {
            if (w[0].0.y > at(0.0, 262.0).y) == front {
                let col = orbit_color(w[0].1);
                p.line_segment([w[0].0, w[1].0], Stroke::new(16.0 * s, if front { col } else { alpha(col, 0.45) }));
            }
        }
    };
    orbit(false);
    let mc = at(252.0, 258.0);
    for i in 0..6 {
        p.circle_filled(mc, (146.0 + i as f32 * 6.0) * s, alpha(LAV_400, 0.05));
    }
    p.circle_filled(mc, 146.0 * s, LAV_300);
    p.circle_filled(mc + Vec2::new(-18.0, -18.0) * s, 120.0 * s, alpha(MOON_100, 0.7));
    let cut = at(322.0, 198.0);
    p.circle_filled(cut, 118.0 * s, tile(cut));
    orbit(true);
    p.circle_filled(at(419.0, 203.0), 13.0 * s, MINT_400);
    p.circle_filled(at(396.0, 108.0), 5.0 * s, alpha(Color32::WHITE, 0.9));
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
/// waxing moon, with a soft terminator and craters on its lit side – the
/// same moon as on Luma's new tab page.
pub fn draw_moon(p: &Painter, c: Pos2, r: f32, phase: f32) {
    let phase = phase.clamp(0.0, 1.0);
    let glow = 0.25 + 0.75 * phase * phase;
    if r > 20.0 {
        for i in 0..16 {
            let k = i as f32 / 15.0;
            p.circle_filled(c, r + 2.0 + 30.0 * (1.0 - k), alpha(LAV_300, (0.003 + 0.014 * k) * glow));
        }
    }
    p.circle_filled(c, r, MOON_DARK);
    p.circle_stroke(c, r, Stroke::new(1.5, alpha(LAV_400, 0.35)));
    if phase < 0.004 {
        return;
    }
    let k = (PI * phase).cos(); // 1 = new, 0 = half, -1 = full
    let feather = (r * 0.03).max(0.8);
    let shade = |x: f32, y: f32| {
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

/// Luma's orbit, tilted around the moon as in the logo. While Luma installs
/// the mint satellite travels along it and the ring fills in behind it.
pub fn draw_moon_orbit(p: &Painter, c: Pos2, moon_r: f32, progress: f32, t: f32, front: bool) {
    let (rx, ry, rot) = (moon_r * 1.75, moon_r * 0.52, -18f32.to_radians());
    let at = |a: f32| {
        let (x, y) = (rx * a.cos(), ry * a.sin());
        c + Vec2::new(x * rot.cos() - y * rot.sin(), x * rot.sin() + y * rot.cos())
    };
    // start at the back left, travel over the back, come round the front
    let start = PI * 0.92;
    let n = 160;
    let done = progress.clamp(0.0, 1.0);
    for i in 0..n {
        let (k0, k1) = (i as f32 / n as f32, (i + 1) as f32 / n as f32);
        let (a0, a1) = (start + TAU * k0, start + TAU * k1);
        let (p0, p1) = (at(a0), at(a1));
        let is_front = a0.sin() > 0.0;
        if is_front != front {
            continue;
        }
        let col = orbit_color(((a0 - start) / TAU).fract());
        let lit = k0 <= done;
        let a = match (lit, front) {
            (true, true) => 1.0,
            (true, false) => 0.55,
            (false, _) => 0.14,
        };
        p.line_segment([p0, p1], Stroke::new(if lit { 3.0 } else { 2.0 }, alpha(col, a)));
    }
    let ha = start + TAU * done;
    if (ha.sin() > 0.0) == front {
        let head = at(ha);
        let pulse = 0.7 + 0.3 * (t * 4.0).sin();
        for i in 0..6 {
            p.circle_filled(head, 3.0 + i as f32 * 1.8, alpha(MINT_400, 0.07 * pulse));
        }
        p.circle_filled(head, 5.0, MINT_400);
    }
}

/// Rings of light around the full moon, a moment after it is full.
pub fn draw_full_moon_glow(p: &Painter, c: Pos2, r: f32, age: f32) {
    let ring = (age / 1.4).clamp(0.0, 1.0);
    if ring < 1.0 {
        p.circle_stroke(c, r + 6.0 + 70.0 * ring, Stroke::new(2.0, alpha(LAV_300, 0.5 * (1.0 - ring))));
    }
    let breathe = 0.5 + 0.5 * (age * 1.6).sin();
    for i in 0..3 {
        p.circle_stroke(
            c,
            r + 8.0 + i as f32 * 8.0,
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
        (Pos2::new(90.0, 70.0), Pos2::new(250.0, 160.0))
    } else {
        let a = PI * (0.1 + 0.15 * hash(seed * 13));
        let start = Pos2::new(60.0 + 380.0 * hash(seed * 17), 50.0 + 90.0 * hash(seed * 19));
        (start, start + Vec2::angled(a) * (150.0 + 50.0 * hash(seed * 23)))
    };
    let inside = PAGE.shrink(PAGE_R);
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
        if inside.contains(p0) && inside.contains(p1) {
            p.line_segment([p0, p1], Stroke::new(2.0 * (1.0 - a), alpha(MOON_100, (1.0 - a) * 0.75 * fade)));
        }
    }
    if inside.contains(head) {
        p.circle_filled(head, 5.0, alpha(LAV_300, 0.22 * fade));
        p.circle_filled(head, 1.8, alpha(Color32::WHITE, fade));
    }
}
