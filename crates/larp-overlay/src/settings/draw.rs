use super::layout::*;
use super::{Control, Row, Setting, SettingsView, Target, SIZE};
use crate::text::{baseline, fit, measure, Face, TextStyle};
use crate::widgets::{self, ButtonLook, Inks, Stepper};
use crate::{Canvas, Picture, Point, Rect, Rgb, Theme, Vram};

pub(super) fn panel(view: &SettingsView, theme: &Theme, scale: f32, opacity: u32) -> Picture {
    let mut canvas = Canvas::panel(SIZE, scale, theme.bg, opacity);
    rail(&mut canvas, theme, view);
    lead(&mut canvas, theme, view);
    list(&mut canvas, theme, view);
    if let Some(memory) = &view.vram {
        vram(&mut canvas, theme, memory);
    }
    if view.info != Default::default() {
        info(&mut canvas, theme, view);
    }
    footer(&mut canvas, theme, view);
    canvas.outline(PANEL, RADIUS, 1.0, theme.line);
    canvas.finish(RADIUS)
}

fn text(c: &mut Canvas, x: f32, y: f32, s: &str, style: TextStyle, colour: Rgb) -> f32 {
    c.text(Point::new(x, baseline(y, style)), s, style, colour)
}

fn centred(c: &mut Canvas, rect: Rect, s: &str, style: TextStyle, colour: Rgb) {
    let s = fit(s, style, rect.width);
    text(c, rect.center().x - measure(&s, style) / 2.0, rect.center().y, &s, style, colour);
}

fn rail(c: &mut Canvas, t: &Theme, view: &SettingsView) {
    c.surface(RAIL, 0.0, t.panel);
    widgets::logo(c, t, Point::new(LOGO.x, LOGO.y), LOGO.width);
    let x = LOGO.right() + 12.0;
    let room = RAIL.right() - x - 10.0;
    text(c, x, LOGO.y + 12.0, "NullSQL", TextStyle::new(Face::Wide, 20.0), t.fg);
    let version = format!("Edited VODKA {}", view.version);
    text(c, x, LOGO.y + 32.0, &fit(&version, SMALL, room), SMALL, t.muted);
    for (i, rect) in tabs(view) {
        let open = i == view.tab;
        let lit = open || view.hover == Some(Target::Tab(i));
        if open {
            c.surface(rect, 9.0, t.hover);
        }
        let name = &view.tabs[i];
        let y = rect.center().y;
        let ink = if lit { t.fg } else { t.muted };
        icon(c, Point::new(rect.x + TAB_ICON, y), name, if open { t.accent } else { ink });
        text(c, rect.x + TAB_NAME, y, &fit(name, TAB, rect.width - TAB_NAME - 6.0), TAB, ink);
    }
}

/// A page's picture, 20 units wide, from strokes on a 24-unit grid. A page
/// without its own gets sliders.
fn icon(c: &mut Canvas, middle: Point, page: &str, colour: Rgb) {
    type Strokes = &'static [&'static [(f32, f32)]];
    // Boxes are x, y, width, height and radius.
    type Boxes = &'static [[f32; 5]];
    let (boxes, strokes): (Boxes, Strokes) = match page {
        "Graphics" => (&[[3.0, 5.0, 18.0, 14.0, 2.5], [6.6, 7.8, 3.6, 3.6, 1.8]],
            &[&[(3.6, 17.0), (9.0, 13.0), (12.5, 15.6), (16.0, 11.5), (20.4, 15.5)]]),
        "Display" => (&[[3.0, 4.0, 18.0, 12.5, 2.0]], &[&[(12.0, 16.5), (12.0, 20.5)], &[(8.0, 20.5), (16.0, 20.5)]]),
        "Controls" => (&[[6.5, 2.8, 11.0, 18.4, 5.5]], &[&[(12.0, 6.6), (12.0, 10.2)]]),
        "Key bindings" => (&[[2.5, 6.0, 19.0, 12.0, 2.5]],
            &[&[(6.2, 10.0), (7.0, 10.0)], &[(10.1, 10.0), (10.9, 10.0)], &[(13.9, 10.0), (14.7, 10.0)],
              &[(17.3, 10.0), (18.1, 10.0)], &[(8.0, 14.3), (16.0, 14.3)]]),
        "Controller" | "DualSense" => (
            if page == "DualSense" { &[[9.0, 6.5, 6.0, 4.6, 1.2]] } else { &[[14.6, 9.0, 2.6, 2.6, 1.3]] },
            if page == "DualSense" { &[PAD] } else { &[PAD, &[(8.0, 8.4), (8.0, 12.2)], &[(6.1, 10.3), (9.9, 10.3)]] },
        ),
        _ => (&[[7.0, 4.4, 4.2, 4.2, 2.1], [13.0, 15.4, 4.2, 4.2, 2.1]],
            &[&[(3.0, 6.5), (7.0, 6.5)], &[(11.2, 6.5), (21.0, 6.5)], &[(3.0, 17.5), (13.0, 17.5)],
              &[(17.2, 17.5), (21.0, 17.5)], &[(3.0, 12.0), (21.0, 12.0)]]),
    };
    const PAD: &[(f32, f32)] = &[
        (7.0, 6.5), (17.0, 6.5), (19.2, 7.6), (20.4, 10.4), (21.4, 15.6), (20.6, 17.9), (18.6, 18.0), (15.6, 14.6),
        (8.4, 14.6), (5.4, 18.0), (3.4, 17.9), (2.6, 15.6), (3.6, 10.4), (4.8, 7.6), (7.0, 6.5),
    ];
    const UNIT: f32 = 20.0 / 24.0;
    const WIDTH: f32 = 1.5;
    let at = |x: f32, y: f32| Point::new(middle.x + (x - 12.0) * UNIT, middle.y + (y - 12.0) * UNIT);
    for &[x, y, width, height, radius] in boxes {
        let from = at(x, y);
        let rect = Rect::new(from.x, from.y, width * UNIT, height * UNIT).inset(-WIDTH / 2.0);
        let rect = Rect { y: from.y - WIDTH / 2.0, height: height * UNIT + WIDTH, ..rect };
        c.outline(rect, radius * UNIT + WIDTH / 2.0, WIDTH, colour);
    }
    for stroke in strokes {
        let points: Vec<_> = stroke.iter().map(|&(x, y)| at(x, y)).collect();
        c.line(&points, WIDTH, colour);
    }
}

fn lead(c: &mut Canvas, t: &Theme, view: &SettingsView) {
    let mut width = LEAD.width;
    if let Some(fps) = view.fps.filter(|v| v.is_finite() && *v >= 0.0) {
        let unit = TextStyle::new(Face::Bold, 16.0);
        let number = TextStyle::new(Face::Wide, 44.0);
        let y = baseline(LEAD.y + 34.0, number);
        let unit_x = LEAD.right() - measure("FPS", unit);
        let digits = format!("{fps:.0}");
        let x = unit_x - 7.0 - measure(&digits, number);
        c.text(Point::new(x, y), &digits, number, t.fg);
        c.text(Point::new(unit_x, y), "FPS", unit, t.muted);
        width = x - LEAD.x - 20.0;
    }
    if let Some(name) = view.tabs.get(view.tab) {
        let style = TextStyle::new(Face::Wide, 28.0);
        text(c, LEAD.x, LEAD.y + 20.0, &fit(name, style, width), style, t.fg);
    }
    if let Some(limit) = &view.limiter {
        let mut detail = String::new();
        for s in [&limit.figure, &limit.tip].into_iter().flatten().filter(|s| !s.is_empty()) {
            if !detail.is_empty() {
                detail.push(' ');
            }
            detail.push_str(s);
            if !s.ends_with(['.', '!', '?']) {
                detail.push('.');
            }
        }
        let colour = if limit.urgent { t.warn } else { t.fg };
        let headline = TextStyle::new(Face::SemiBold, 15.0);
        text(c, LEAD.x, LEAD.y + 50.0, &fit(&limit.headline, headline, width), headline, colour);
        text(c, LEAD.x, LEAD.y + 71.0, &fit(&detail, NOTE, width), NOTE, t.muted);
    }
}

fn list(c: &mut Canvas, t: &Theme, view: &SettingsView) {
    let list = List::new(view);
    c.clipped(LIST, |c| {
        for (i, rect, line) in list.visible_rows() {
            match &view.rows[i] {
                Row::Heading { title, major, .. } => {
                    let style = if *major { TITLE } else { TextStyle::new(Face::Bold, 15.0) };
                    // Wait until the heading clears the footer, including descenders.
                    let y = rect.y + line.title_middle;
                    if y + NOTE_HEIGHT / 2.0 > LIST.bottom() {
                        break;
                    }
                    let right = rect.right() - (LABEL_X - rect.x);
                    if *major {
                        c.fill(rule(LABEL_X, rect.y, right), t.line);
                    }
                    text(c, LABEL_X, y, &fit(title, style, right - LABEL_X), style, t.fg);
                    let mut y = rect.y + line.note_top;
                    for note in &line.notes {
                        text(c, LABEL_X, y + NOTE_HEIGHT / 2.0, note, NOTE, t.muted);
                        y += NOTE_HEIGHT;
                    }
                }
                Row::Setting(setting) => row(c, t, view, i, rect, setting),
            }
        }
    });
    if let Some(thumb) = list.thumb() {
        let hover = matches!(view.hover, Some(Target::Scrollbar(_)));
        c.rounded(thumb, 2.0, if hover { t.muted } else { Inks::new(t, false).off });
    }
}

fn row(c: &mut Canvas, t: &Theme, view: &SettingsView, i: usize, rect: Rect, setting: &Setting) {
    let selected = view.selected == i;
    let inks = Inks::new(t, selected);
    if selected {
        // Opaque at any panel opacity, or its dark text would be lost.
        c.rounded(rect, 9.0, inks.ground);
    }
    let y = rect.center().y;
    let control = control_rect(&setting.control, y);
    let style = if selected { LABEL_SELECTED } else { LABEL };
    let label = label(setting, control, style);
    text(c, LABEL_X, y, &label.text, style, inks.text);
    if let (Some(tag), Some(bounds)) = (&setting.tag, label.tag) {
        let ink = if tag.warn {
            c.rounded(bounds, 5.0, t.warn);
            t.on_warn
        } else {
            c.outline(bounds, 5.0, 1.0, inks.off);
            inks.muted
        };
        centred(c, bounds.inset(4.0), &tag.text, TAG, ink);
    }
    if let Some(dot) = label.dot {
        c.circle(dot, DOT_RADIUS, inks.accent);
    }

    let hover = view.hover;
    let pressed = hover == Some(Target::Press(i));
    match &setting.control {
        Control::Stepper { value, index, count } => {
            let hover = match hover {
                Some(Target::Previous(n)) if n == i => -1,
                Some(Target::Next(n)) if n == i => 1,
                _ => 0,
            };
            let stepper = Stepper {
                value, previous: *index > 0, next: *index < count.saturating_sub(1),
                hover, selected,
            };
            widgets::stepper(c, t, control, &stepper);
        }
        Control::Switch(on) => {
            if hover == Some(Target::Switch(i)) {
                c.rounded(highlight(control), 15.0, inks.hover);
            }
            widgets::switch(c, t, control, *on, selected);
        }
        Control::Slider { value, fraction } => {
            if matches!(hover, Some(Target::Slider(n, _)) if n == i) {
                c.rounded(highlight(control), 7.0, inks.hover);
            }
            widgets::slider(c, t, control, *fraction, selected);
            let bounds = slider_value(control);
            let s = fit(value, VALUE, bounds.width);
            text(c, bounds.right() - measure(&s, VALUE), y, &s, VALUE, inks.text);
        }
        Control::Key { text, listening } => {
            let look = if *listening { ButtonLook::Listening } else { ButtonLook::Key };
            widgets::button(c, t, control, text, look, pressed, selected);
        }
        Control::Pad { buttons, look, listening } => {
            let text = pad_text(buttons, *listening);
            let look_of = if *listening { ButtonLook::Listening } else { ButtonLook::Key };
            widgets::button(c, t, control, text, look_of, pressed, selected);
            if text.is_empty() {
                let wide = crate::pad::row_width(buttons, *look, PAD_ICON, PAD_GAP);
                let x = control.center().x - wide / 2.0;
                crate::pad::draw_row(c, x, control.center().y, PAD_ICON, PAD_GAP, buttons, *look);
            }
        }
        Control::Button(text) => widgets::button(c, t, control, text, ButtonLook::Plain, pressed, selected),
        Control::Fixed(value) => {
            let s = fit(value, VALUE, control.width);
            text(c, VALUE_RIGHT - measure(&s, VALUE), y, &s, VALUE, inks.muted);
        }
    }
}

fn vram_suffix(target: Option<u64>, budget: u64) -> String {
    let (limit, label) = match target {
        Some(n) if n > 0 => (n, "target"),
        _ if budget > 0 => (budget, "budget"),
        _ => return " GiB".into(),
    };
    format!(" / {:.1} GiB {label}", limit as f64 / 1_073_741_824.0)
}

#[test]
fn vram_label_distinguishes_target_from_budget_and_fits_the_rail() {
    let gib = 1u64 << 30;
    assert_eq!(vram_suffix(Some(12 * gib), 16 * gib), " / 12.0 GiB target");
    assert_eq!(vram_suffix(None, 16 * gib), " / 16.0 GiB budget");
    assert_eq!(vram_suffix(Some(0), 16 * gib), " / 16.0 GiB budget");
    assert_eq!(vram_suffix(Some(0), 0), " GiB");
    let bold = TextStyle::new(Face::Bold, BODY.size);
    for target in [None, Some(128 * gib)] {
        let suffix = vram_suffix(target, 128 * gib);
        let width = measure("128.0", bold) + measure(&suffix, BODY);
        assert!(width <= BAR.width, "VRAM row needs {width} pixels");
    }
}

fn vram(c: &mut Canvas, t: &Theme, memory: &Vram) {
    let bold = TextStyle::new(Face::Bold, BODY.size);
    let gb = |bytes: u64| bytes as f64 / 1_073_741_824.0;
    text(c, VRAM.x, VRAM.y + 9.0, "Video memory", BODY, t.muted);
    let y = VRAM.y + 31.0;
    let width = text(c, VRAM.x, y, &format!("{:.1}", gb(memory.used)), bold, t.fg);
    text(c, VRAM.x + width, y, &vram_suffix(memory.target, memory.budget), BODY, t.muted);
    widgets::vram_bar(c, t, BAR, memory);
}

fn info(c: &mut Canvas, t: &Theme, view: &SettingsView) {
    let layout = InfoCard::new(view);
    c.shaded(layout.rect, 12.0, t.bg.mix(t.accent, 0.17), t.panel);
    let x = layout.rect.x + INSET;
    widgets::beams(c, t, Point::new(x, layout.rect.y + INSET), BEAMS);
    let mut y = layout.title_y + TITLE_HEIGHT / 2.0;
    for title in &layout.title {
        text(c, x, y, title, TITLE, t.fg);
        y += TITLE_HEIGHT;
    }
    y = layout.notice_y + NOTE_HEIGHT / 2.0;
    for line in &layout.notice {
        text(c, x, y, line, BODY, t.warn);
        y += NOTE_HEIGHT;
    }
    y = layout.about_y + NOTE_HEIGHT / 2.0;
    for line in &layout.about {
        text(c, x, y, line, BODY, t.muted);
        y += NOTE_HEIGHT;
    }
    y = layout.facts_y + NOTE_HEIGHT / 2.0;
    for (label, value) in view.info.facts.iter().take(layout.fact_count) {
        let label = fit(label, BODY, INNER / 2.0);
        let width = text(c, x, y, &label, BODY, t.muted);
        let style = TextStyle::new(Face::SemiBold, BODY.size);
        let value = fit(value, style, INNER - width - 14.0);
        text(c, x + INNER - measure(&value, style), y, &value, style, t.fg);
        y += FACT_HEIGHT;
    }
    if let Some(rect) = layout.reset {
        widgets::button(c, t, rect, RESET, ButtonLook::Plain, view.hover == Some(Target::Reset), false);
    }
}

fn footer(c: &mut Canvas, t: &Theme, view: &SettingsView) {
    c.fill(rule(FOOT.x, FOOT.y, FOOT.right()), t.line);
    let style = TextStyle::new(Face::SemiBold, 14.0);
    let y = CLOSE.center().y;
    let hover = view.hover == Some(Target::Close);
    if hover {
        c.rounded(CLOSE, 7.0, t.hover);
    }
    let key = CLOSE.right() - 8.0 - widgets::cap_width("Esc");
    widgets::key_cap(c, t, Point::new(key, y), "Esc");
    text(c, key - 8.0 - measure("Close", style), y, "Close", style, if hover { t.fg } else { t.muted });

    let mut x = FOOT.x;
    for hint in &view.hints {
        let width = widgets::key_hint_width(hint);
        if x + width > CLOSE.x - 16.0 {
            break;
        }
        widgets::key_hint(c, t, Point::new(x, y), hint);
        x += width + 18.0;
    }
    if let Some(status) = &view.status {
        let right = CLOSE.x - 14.0;
        let s = fit(&status.text, style, (right - x).max(0.0));
        text(c, right - measure(&s, style), y, &s, style, if status.problem { t.danger } else { t.fg });
    }
}
