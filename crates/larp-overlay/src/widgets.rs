//! The pieces the panels share, each drawn into a rectangle it is given.

use crate::canvas::Canvas;
use crate::geometry::{Point, Rect};
use crate::text::{self, Face, TextStyle};
use crate::theme::{Rgb, Theme};
use crate::{KeyHint, Vram};

const CONTROL_RADIUS: f32 = 7.0;
const BORDER: f32 = 1.0;
const WHITE: Rgb = Rgb::hex(0xffffff);

fn centered(canvas: &mut Canvas, rect: Rect, label: &str, style: TextStyle, colour: Rgb) {
    // Allow for rounding when the view adds padding and we subtract it.
    let label = text::fit(label, style, rect.width + 0.001);
    let x = rect.center().x - text::measure(&label, style) / 2.0;
    let y = text::baseline(rect.center().y, style);
    canvas.text(Point::new(x, y), &label, style, colour);
}

/// The NullSQL mark, a rounded square `size` wide with the bladed N.
pub fn logo(canvas: &mut Canvas, theme: &Theme, at: Point, size: f32) {
    // Keep the closed paths in the launcher logo's coordinates.
    enum Edge {
        Line(f32, f32),
        Quad(f32, f32, f32, f32),
    }
    use Edge::{Line, Quad};
    const SQUARE: &[Edge] = &[
        Line(588.0, 630.0), Quad(588.0, 545.0, 673.0, 545.0), Line(863.0, 545.0), Quad(948.0, 545.0, 948.0, 630.0),
        Line(948.0, 823.0), Quad(948.0, 908.0, 863.0, 908.0), Line(673.0, 908.0), Quad(588.0, 908.0, 588.0, 823.0),
    ];
    const LETTER: &[&[Edge]] = &[
        &[
            Line(649.0, 832.0), Quad(640.0, 832.0, 640.0, 823.0), Line(640.0, 631.0),
            Quad(640.0, 622.0, 649.0, 622.0), Line(701.0, 622.0), Quad(710.0, 622.0, 716.0, 628.7),
            Line(890.0, 825.3), Quad(896.0, 832.0, 887.0, 832.0), Line(835.0, 832.0),
            Quad(826.0, 832.0, 820.2, 825.1), Line(704.6, 687.1), Quad(702.0, 684.0, 702.0, 688.0),
            Line(702.0, 823.0), Quad(702.0, 832.0, 693.0, 832.0),
        ],
        &[
            Line(834.0, 649.0), Quad(834.0, 644.0, 838.6, 642.1), Line(891.4, 619.9),
            Quad(896.0, 618.0, 896.0, 623.0), Line(896.0, 647.0), Quad(896.0, 652.0, 891.4, 653.9),
            Line(838.6, 676.1), Quad(834.0, 678.0, 834.0, 673.0),
        ],
        &[
            Line(834.0, 697.0), Quad(834.0, 692.0, 838.6, 690.1), Line(891.4, 667.9),
            Quad(896.0, 666.0, 896.0, 671.0), Line(896.0, 695.0), Quad(896.0, 700.0, 891.4, 701.9),
            Line(838.6, 724.1), Quad(834.0, 726.0, 834.0, 721.0),
        ],
        &[
            Line(834.0, 745.0), Quad(834.0, 740.0, 838.6, 738.1), Line(891.4, 715.9),
            Quad(896.0, 714.0, 896.0, 719.0), Line(896.0, 751.0), Quad(896.0, 756.0, 891.4, 757.9),
            Line(838.6, 780.1), Quad(834.0, 782.0, 834.0, 777.0),
        ],
    ];
    const STEPS: usize = 8;
    if !size.is_finite() || size <= 0.0 {
        return;
    }
    // viewBox="588 545 360 363", centred in a square viewport.
    let scale = size / 363.0;
    let point = |x: f32, y: f32| Point::new(at.x + (x - 586.5) * scale, at.y + (y - 545.0) * scale);
    let mut points = Vec::with_capacity(20 * STEPS);
    let letter = LETTER.iter().map(|&path| (path, theme.on_accent));
    for (path, colour) in std::iter::once((SQUARE, theme.accent)).chain(letter) {
        points.clear();
        let mut start = at;
        for edge in path {
            match *edge {
                Line(x, y) => {
                    start = point(x, y);
                    points.push(start);
                }
                Quad(cx, cy, x, y) => {
                    let control = point(cx, cy);
                    let end = point(x, y);
                    for i in 1..=STEPS {
                        let t = i as f32 / STEPS as f32;
                        let u = 1.0 - t;
                        let quad = |a, b, c| u * u * a + 2.0 * u * t * b + t * t * c;
                        points.push(Point::new(quad(start.x, control.x, end.x), quad(start.y, control.y, end.y)));
                    }
                    start = end;
                }
            }
        }
        canvas.polygon(&points, colour);
    }
}

/// The N of the logo as light columns: x, top and bottom in a 266 by 222 box.
const BEAMS: &[[f32; 3]] = &[
    [9.0, 6.8, 215.2], [16.0, 6.0, 216.0], [23.0, 6.0, 216.0], [30.0, 6.0, 216.0],
    [37.0, 6.0, 216.0], [44.0, 6.0, 216.0], [51.0, 6.0, 216.0], [58.0, 6.0, 216.0],
    [65.0, 6.0, 212.8], [72.0, 7.0, 74.6], [79.0, 11.2, 82.9], [86.0, 18.9, 91.3],
    [93.0, 26.8, 99.6], [100.0, 34.7, 108.0], [107.0, 42.6, 116.3], [114.0, 50.6, 124.7],
    [121.0, 58.5, 133.1], [128.0, 66.4, 141.4], [135.0, 74.3, 149.8], [142.0, 82.2, 158.1],
    [149.0, 90.1, 166.5], [156.0, 98.0, 174.8], [163.0, 105.9, 183.2], [170.0, 113.8, 191.6],
    [177.0, 121.7, 199.9], [184.0, 129.6, 208.3], [191.0, 137.6, 214.1], [198.0, 145.5, 215.9],
    [205.0, 25.3, 59.3], [205.0, 73.3, 107.3], [205.0, 121.3, 163.3], [205.0, 153.4, 216.0],
    [212.0, 22.4, 56.4], [212.0, 70.4, 104.4], [212.0, 118.4, 160.4], [212.0, 161.3, 216.0],
    [219.0, 19.4, 53.4], [219.0, 67.4, 101.4], [219.0, 115.4, 157.4], [219.0, 169.2, 216.0],
    [226.0, 16.5, 50.5], [226.0, 64.5, 98.5], [226.0, 112.5, 154.5], [226.0, 177.1, 216.0],
    [233.0, 13.5, 47.5], [233.0, 61.5, 95.5], [233.0, 109.5, 151.5], [233.0, 185.0, 216.0],
    [240.0, 10.6, 44.6], [240.0, 58.6, 92.6], [240.0, 106.6, 148.6], [240.0, 192.9, 216.0],
    [247.0, 7.6, 41.6], [247.0, 55.6, 89.6], [247.0, 103.6, 145.6], [247.0, 200.8, 216.0],
    [254.0, 4.7, 38.7], [254.0, 52.7, 86.7], [254.0, 100.7, 142.7], [254.0, 208.7, 215.8],
];

/// The N in columns of light, `height` high.
pub fn beams(canvas: &mut Canvas, theme: &Theme, at: Point, height: f32) {
    let k = height / 222.0;
    let shade = |y: f32| theme.fg.mix(theme.accent, ((y - 4.0) / 118.0).clamp(0.0, 1.0));
    for &[x, top, bottom] in BEAMS {
        let rect = Rect::new(at.x + x * k, at.y + top * k, 3.0 * k, (bottom - top) * k);
        canvas.beam(rect, shade(top), shade(bottom));
    }
}

const CAP_STYLE: TextStyle = TextStyle::new(Face::SemiBold, 12.0);
const CAP_HEIGHT: f32 = 21.0;
const CAP_MIN: f32 = 22.0;
const CAP_PADDING: f32 = 6.0;
const CAP_RADIUS: f32 = 5.0;
const ARROW_LENGTH: f32 = 10.0;
const ARROW_HEAD: f32 = 2.2;
const ARROW_STROKE: f32 = 1.1;
const CAP_LABEL_MAX: f32 = 120.0;
const HINT_STYLE: TextStyle = TextStyle::new(Face::Regular, 14.0);
const HINT_GAP: f32 = 3.0;
/// More room between the last cap and what it does.
const ACTION_GAP: f32 = 4.0;
const ACTION_MAX: f32 = 240.0;

fn arrow(key: &str) -> Option<Point> {
    match key {
        "Up" => Some(Point::new(0.0, -1.0)),
        "Down" => Some(Point::new(0.0, 1.0)),
        "Left" => Some(Point::new(-1.0, 0.0)),
        "Right" => Some(Point::new(1.0, 0.0)),
        _ => None,
    }
}

pub fn cap_width(key: &str) -> f32 {
    if let Some(d) = arrow(key) {
        if d.x == 0.0 { CAP_MIN } else { CAP_STYLE.size + CAP_PADDING * 2.0 }
    } else {
        (text::measure(key, CAP_STYLE).min(CAP_LABEL_MAX) + CAP_PADDING * 2.0).max(CAP_MIN)
    }
}

/// A key cap, its left and middle at `at`; its width.
pub fn key_cap(canvas: &mut Canvas, theme: &Theme, at: Point, key: &str) -> f32 {
    let rect = Rect::new(at.x, at.y - CAP_HEIGHT / 2.0, cap_width(key), CAP_HEIGHT);
    canvas.rounded(rect, CAP_RADIUS, theme.line);
    if let Some(d) = arrow(key) {
        let c = rect.center();
        let p = |along: f32, across: f32| {
            Point::new(c.x + d.x * along - d.y * across, c.y + d.y * along + d.x * across)
        };
        let half = ARROW_LENGTH / 2.0;
        let tip = p(half, 0.0);
        let wing = |side| p(half - ARROW_HEAD, side);
        canvas.line(&[p(-half, 0.0), tip], ARROW_STROKE, theme.fg);
        canvas.line(&[wing(-ARROW_HEAD), tip, wing(ARROW_HEAD)], ARROW_STROKE, theme.fg);
    } else {
        centered(canvas, rect.inset(CAP_PADDING), key, CAP_STYLE, theme.fg);
    }
    rect.width
}

/// The caps of `hint` and what they do, from `at` (left, middle); the width.
pub fn key_hint(canvas: &mut Canvas, theme: &Theme, at: Point, hint: &KeyHint) -> f32 {
    let mut width = 0.0;
    for key in &hint.keys {
        width += key_cap(canvas, theme, Point::new(at.x + width, at.y), key) + HINT_GAP;
    }
    width += ACTION_GAP;
    let action = text::fit(&hint.action, HINT_STYLE, ACTION_MAX);
    let baseline = Point::new(at.x + width, text::baseline(at.y, HINT_STYLE));
    width + canvas.text(baseline, &action, HINT_STYLE, theme.muted)
}

/// The width [`key_hint`] takes.
pub fn key_hint_width(hint: &KeyHint) -> f32 {
    let caps: f32 = hint.keys.iter().map(|key| cap_width(key) + HINT_GAP).sum();
    caps + ACTION_GAP + text::measure(&text::fit(&hint.action, HINT_STYLE, ACTION_MAX), HINT_STYLE)
}

const SLAB_HIGHLIGHT: f32 = 0.24;

const STEP_ARROW: f32 = 28.0;
const STEP_STYLE: TextStyle = TextStyle::new(Face::SemiBold, 15.0);
const CHEVRON_SCALE: f32 = 14.0 / 16.0;

/// The parts of a stepper, shared by drawing and hit testing.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct StepperParts {
    pub previous: Rect,
    pub value: Rect,
    pub next: Rect,
}

pub fn stepper_parts(rect: Rect) -> StepperParts {
    let width = rect.width.max(0.0);
    let side = STEP_ARROW.min(width / 2.0);
    let value = Rect::new(rect.x + side, rect.y, width - side * 2.0, rect.height);
    StepperParts {
        previous: Rect::new(rect.x, rect.y, side, rect.height),
        value,
        next: Rect::new(value.right(), rect.y, side, rect.height),
    }
}

/// What a stepper shows.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Stepper<'a> {
    pub value: &'a str,
    pub previous: bool,
    pub next: bool,
    /// The arrow under the pointer: -1, 1 or neither.
    pub hover: i8,
    /// Drawn on the selected row.
    pub selected: bool,
}

pub fn stepper(canvas: &mut Canvas, theme: &Theme, rect: Rect, stepper: &Stepper) {
    let parts = stepper_parts(rect);
    let inks = Inks::new(theme, stepper.selected);
    for (part, enabled, direction) in [(parts.previous, stepper.previous, -1), (parts.next, stepper.next, 1)] {
        if enabled && stepper.hover == direction {
            canvas.rounded(part, CONTROL_RADIUS, inks.hover);
        }
        let colour = if enabled { inks.accent } else { inks.ground.mix(inks.accent, 0.3) };
        let c = part.center();
        let dx = CHEVRON_SCALE * f32::from(direction);
        let dy = CHEVRON_SCALE * 5.5;
        let points = [
            Point::new(c.x - 2.5 * dx, c.y - dy),
            Point::new(c.x + 2.5 * dx, c.y),
            Point::new(c.x - 2.5 * dx, c.y + dy),
        ];
        canvas.clipped(part, |canvas| canvas.line(&points, 2.2 * CHEVRON_SCALE, colour));
    }
    centered(canvas, parts.value, stepper.value, STEP_STYLE, inks.text);
}

/// The colours of a row's controls. The selected row is the page inverted.
pub struct Inks {
    pub ground: Rgb,
    pub text: Rgb,
    pub muted: Rgb,
    pub accent: Rgb,
    pub hover: Rgb,
    /// What a switch or a track is while off or empty.
    pub off: Rgb,
}

impl Inks {
    pub fn new(theme: &Theme, selected: bool) -> Self {
        let (ground, text) = if selected { (theme.fg, theme.bg) } else { (theme.bg, theme.fg) };
        let accent = if !selected {
            theme.accent
        } else if theme.accent.contrast(ground) < 2.0 {
            // A black or white accent is the selected row's own colour.
            text
        } else {
            theme.accent.mix(text, 0.3)
        };
        Self {
            ground,
            text,
            muted: if selected { text.mix(ground, 0.32) } else { theme.muted },
            accent,
            hover: if selected { ground.mix(text, 0.14) } else { theme.hover },
            off: ground.mix(text, 0.27),
        }
    }
}

const SWITCH_INSET: f32 = 3.0;

pub fn switch(canvas: &mut Canvas, theme: &Theme, rect: Rect, on: bool, selected: bool) {
    let end = rect.height.min(rect.width).max(0.0) / 2.0;
    let x = if on { rect.right() - end } else { rect.x + end };
    let inks = Inks::new(theme, selected);
    let track = if !on { inks.off } else if theme.accent.contrast(inks.ground) < 2.0 { inks.accent } else { theme.accent };
    canvas.rounded(rect, end, track);
    // White unless the accent is too pale to show it.
    let ink = if on && track.contrast(WHITE) < 2.5 { Rgb::hex(0) } else { WHITE };
    let knob = Point::new(x, rect.center().y);
    canvas.circle(knob, (end - SWITCH_INSET).max(0.0), ink);
}

const THUMB_RADIUS: f32 = 7.0;
const TRACK_HEIGHT: f32 = 4.0;

fn unit(fraction: f32) -> f32 {
    fraction.max(0.0).min(1.0)
}

fn slider_travel(rect: Rect) -> (f32, f32) {
    let width = rect.width.max(0.0);
    let radius = THUMB_RADIUS.min(width / 2.0);
    (rect.x + radius, width - radius * 2.0)
}

/// A slider's track in `rect`, its knob at `fraction` (0 to 1).
pub fn slider(canvas: &mut Canvas, theme: &Theme, rect: Rect, fraction: f32, selected: bool) {
    let inks = Inks::new(theme, selected);
    let (start, travel) = slider_travel(rect);
    let middle = rect.center().y;
    let x = start + travel * unit(fraction);
    let height = TRACK_HEIGHT.min(rect.height.max(0.0));
    let track = Rect::new(rect.x, middle - height / 2.0, rect.width, height);
    canvas.rounded(track, height / 2.0, inks.off);
    let filled = Rect { width: x - rect.x, ..track };
    canvas.rounded(filled, height / 2.0, inks.accent);
    canvas.circle(Point::new(x, middle), THUMB_RADIUS.min(rect.width.min(rect.height).max(0.0) / 2.0), inks.text);
}

/// The fraction a pointer at `x` means on the slider in `rect`.
pub fn slider_fraction(rect: Rect, x: f32) -> f32 {
    let (start, travel) = slider_travel(rect);
    if travel > 0.0 { unit((x - start) / travel) } else { 0.0 }
}

/// How a button looks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ButtonLook {
    Plain,
    /// A key binding: a button with a line around it.
    Key,
    /// Waiting for a key.
    Listening,
}

const BUTTON_STYLE: TextStyle = TextStyle::new(Face::SemiBold, 15.5);
const BUTTON_PADDING: f32 = 14.0;
const KEY_PADDING: f32 = 12.0;
const SLAB_STOP: f32 = 0.6;

fn listening(canvas: &mut Canvas, theme: &Theme, rect: Rect) {
    // The listening key has the same highlight as a tab, without the lean.
    let scale = canvas.scale();
    let top = theme.accent.mix(WHITE, SLAB_HIGHLIGHT);
    let first = (rect.y * scale).floor() as i32;
    let last = (rect.bottom() * scale).ceil() as i32;
    for row in first..last {
        let y = row as f32 / scale;
        let t = (y + 0.5 / scale - rect.y) / (rect.height * SLAB_STOP);
        let strip = Rect::new(rect.x, y, rect.width, 1.0 / scale);
        canvas.clipped(strip, |canvas| canvas.rounded(rect, CONTROL_RADIUS, top.mix(theme.accent, unit(t))));
    }
}

pub fn button(
    canvas: &mut Canvas, theme: &Theme, rect: Rect, label: &str, look: ButtonLook, hover: bool, selected: bool,
) {
    let colour = if look == ButtonLook::Listening {
        listening(canvas, theme, rect);
        theme.on_accent
    } else {
        let bg = if hover { theme.hover } else if selected { theme.bg } else { theme.surface };
        canvas.rounded(rect, CONTROL_RADIUS, bg);
        if look == ButtonLook::Key {
            canvas.outline(rect, CONTROL_RADIUS, BORDER, theme.line.mix(theme.fg, 0.08));
        }
        theme.fg
    };
    let padding = if look == ButtonLook::Plain { BUTTON_PADDING } else { KEY_PADDING };
    let inner = Rect::new(rect.x + padding, rect.y, (rect.width - padding * 2.0).max(0.0), rect.height);
    centered(canvas, inner, label, BUTTON_STYLE, colour);
}

const METER_RADIUS: f32 = 2.5;

/// A thin bar filled to `fraction`.
pub fn meter(canvas: &mut Canvas, theme: &Theme, rect: Rect, fraction: f32, accent: bool) {
    canvas.rounded(rect, METER_RADIUS, Inks::new(theme, false).off);
    let filled = Rect { width: rect.width * unit(fraction), ..rect };
    canvas.rounded(filled, METER_RADIUS, if accent { theme.accent } else { theme.fg });
}

const SEGMENT_RADIUS: f32 = 3.0;
const SEGMENT_GAP: f32 = 1.0;
const MARK_WIDTH: f32 = 3.0;
const MARK_EXTRA: f32 = 3.0;
const MARK_GAP: f32 = 2.0;
const MARK_RADIUS: f32 = 2.0;

/// The card's memory: its pools as segments from bright to dim, and a mark
/// at the target.
pub fn vram_bar(canvas: &mut Canvas, theme: &Theme, rect: Rect, vram: &Vram) {
    if !(rect.width >= MARK_WIDTH && rect.height > 0.0) {
        return;
    }
    // The pools and the driver's figure can come from different samples.
    let total: u128 = vram.pools.iter().map(|pool| u128::from(pool.bytes)).sum();
    let scale = total.max(u128::from(vram.budget.max(vram.used))).max(1);
    let position = |bytes: u128| rect.x + rect.width * (bytes.min(scale) as f32 / scale as f32);
    let limit = vram.target.filter(|&n| n > 0).unwrap_or(vram.budget);
    let warning = limit > 0 && vram.used > limit;
    let mark = position(u128::from(limit)).min(rect.right() - MARK_WIDTH);

    // Leave the marker's ring unpainted so it matches the panel under the bar.
    let paint = |canvas: &mut Canvas, left: f32, right: f32, colour| {
        if right <= left {
            return;
        }
        let span = Rect::new(left, rect.y, right - left, rect.height);
        canvas.clipped(span, |canvas| canvas.rounded(rect, SEGMENT_RADIUS, colour));
    };
    let span = |canvas: &mut Canvas, left: f32, right: f32, colour| {
        if limit > 0 {
            paint(canvas, left, right.min(mark - MARK_GAP), colour);
            paint(canvas, left.max(mark + MARK_WIDTH + MARK_GAP), right, colour);
        } else {
            paint(canvas, left, right, colour);
        }
    };

    let mut bytes = 0;
    let mut x = rect.x;
    for (i, pool) in vram.pools.iter().enumerate() {
        bytes += u128::from(pool.bytes);
        let end = position(bytes);
        let colour = if warning { theme.warn } else { segment_colour(theme, i, vram.pools.len()) };
        span(canvas, x, end - SEGMENT_GAP, colour);
        span(canvas, x.max(end - SEGMENT_GAP), end, theme.bg);
        x = end;
    }
    // The driver may report usage even when no pool breakdown is available.
    let used = position(u128::from(vram.used));
    span(canvas, x, used, if warning { theme.warn } else { theme.fg });
    span(canvas, x.max(used), rect.right(), theme.line);
    if limit > 0 {
        let marker = Rect::new(mark, rect.y - MARK_EXTRA, MARK_WIDTH, rect.height + 2.0 * MARK_EXTRA);
        canvas.rounded(marker, MARK_RADIUS, theme.accent);
    }
}

/// The colour of segment `index` of `count`, for a legend beside the bar.
pub fn segment_colour(theme: &Theme, index: usize, count: usize) -> Rgb {
    const SHADES: [f32; 6] = [1.0, 0.78, 0.60, 0.46, 0.35, 0.26];
    let i = index.min(count.saturating_sub(1)).min(SHADES.len() - 1);
    theme.bg.mix(theme.fg, SHADES[i])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Pool, Size};

    #[test]
    fn stepper_parts_tile_the_control_even_when_narrow() {
        for width in [0.0, 25.0, 68.0, 232.0] {
            let rect = Rect::new(7.5, 20.0, width, 34.0);
            let parts = stepper_parts(rect);
            let regions = [parts.previous, parts.value, parts.next];
            assert_eq!(parts.previous.x, rect.x);
            assert_eq!(parts.previous.right(), parts.value.x);
            assert_eq!(parts.value.right(), parts.next.x);
            assert_eq!(parts.next.right(), rect.right());
            for region in regions {
                assert_eq!((region.y, region.height), (rect.y, rect.height));
                assert!(region.width >= 0.0);
            }
        }
    }

    #[test]
    fn slider_tracks_the_thumb_and_clamps_during_drag() {
        let rect = Rect::new(10.5, 10.0, 164.0, 24.0);
        let (start, travel) = slider_travel(rect);
        for fraction in [0.0, 0.25, 0.5, 0.73, 1.0] {
            let x = start + travel * fraction;
            assert!((slider_fraction(rect, x) - fraction).abs() < 1e-6);
        }
        assert_eq!(slider_fraction(rect, -100.0), 0.0);
        assert_eq!(slider_fraction(rect, 500.0), 1.0);
        assert_eq!(slider_fraction(rect, f32::NAN), 0.0);
        assert_eq!(slider_fraction(Rect::default(), 10.0), 0.0);
    }

    #[test]
    fn vram_fits_all_pools_even_when_the_sum_exceeds_the_counter_range() {
        let theme = Theme::EMBER;
        let mut canvas = Canvas::new(Size::new(120.0, 20.0), 1.0, theme.panel);
        let bar = Rect::new(10.0, 6.0, 100.0, 8.0);
        let pool = Pool { name: String::new(), bytes: u64::MAX };
        let vram = Vram { budget: u64::MAX, pools: vec![pool; 2], ..Vram::default() };
        vram_bar(&mut canvas, &theme, bar, &vram);
        let picture = canvas.finish(0.0);
        for row in picture.pixels.chunks_exact(120) {
            assert!(row[..10].iter().chain(&row[110..]).all(|&pixel| pixel == theme.panel.0));
        }
        let middle = &picture.pixels[10 * 120..];
        assert_eq!(middle[20], theme.fg.0);
        assert_eq!(middle[58], theme.panel.0);
        assert_eq!(middle[60], theme.accent.0);
        assert_eq!(middle[90], segment_colour(&theme, 1, 2).0);
    }

    #[test]
    fn over_target_usage_without_pools_keeps_the_marker_and_gap() {
        let theme = Theme::EMBER;
        let mut canvas = Canvas::new(Size::new(100.0, 16.0), 1.0, theme.bg);
        let vram = Vram { budget: 100, target: Some(50), used: 80, pools: vec![] };
        vram_bar(&mut canvas, &theme, Rect::new(0.0, 4.0, 100.0, 8.0), &vram);
        let picture = canvas.finish(0.0);
        let row = &picture.pixels[8 * 100..];
        assert_eq!(row[30], theme.warn.0);
        assert_eq!(row[49], theme.bg.0);
        assert_eq!(row[51], theme.accent.0);
        assert_eq!(row[54], theme.bg.0);
        assert_eq!(row[79], theme.warn.0);
        assert_eq!(row[80], theme.line.0);
    }
}
