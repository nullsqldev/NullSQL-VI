//! Host-side panels blended over the completed back buffer, including frame
//! generation presents. While hidden, the present only reads one flag.
//! F9 and F10 share a drawing worker. The small notices fit around the
//! panels actually drawn on this frame.

pub mod advisor;
mod blend;
mod copy;
mod fit;
pub mod perf;
mod places;

pub use perf::settings_stats;
pub use places::{SettingsTransform, hide, settings_point, settings_point_is_current, settings_transform, show_settings};
pub(crate) use copy::record;
pub(crate) use places::{hide_alert, hide_corner, hide_top, menu_shown, show_notice, show_perf, show_progress, shown, top_shown};

use std::sync::OnceLock;
use std::sync::atomic::{AtomicU32, Ordering};

/// The version of the running `vodka.exe`, for the panels. Set once at start.
static VERSION: OnceLock<String> = OnceLock::new();

pub fn set_version(version: &str) {
    let _ = VERSION.set(version.to_owned());
}

pub fn version() -> &'static str {
    VERSION.get().map_or("", String::as_str)
}

static PANEL_PERCENT: AtomicU32 = AtomicU32::new(100);

/// Resize the F9 panel on its next drawing, within 75% to 200%.
pub fn ask_panel_scale(percent: u32) {
    PANEL_PERCENT.store(percent.clamp(75, 200), Ordering::Relaxed);
}

/// The requested F9 size before fitting the panel to the output.
pub fn panel_scale() -> u32 {
    PANEL_PERCENT.load(Ordering::Relaxed)
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[repr(u32)]
pub enum PanelPosition {
    #[default]
    TopLeft,
    TopRight,
    BottomLeft,
    BottomRight,
}

impl PanelPosition {
    pub fn from_index(index: u32) -> Self {
        match index {
            1 => Self::TopRight,
            2 => Self::BottomLeft,
            3 => Self::BottomRight,
            _ => Self::TopLeft,
        }
    }
}

static POSITION: AtomicU32 = AtomicU32::new(0);
static MENU_PERCENT: AtomicU32 = AtomicU32::new(100);
static OPACITY: AtomicU32 = AtomicU32::new(80);

pub fn ask_panel_position(position: PanelPosition) {
    POSITION.store(position as u32, Ordering::Relaxed);
}

pub fn panel_position() -> PanelPosition {
    PanelPosition::from_index(POSITION.load(Ordering::Relaxed))
}

pub fn ask_menu_scale(percent: u32) {
    MENU_PERCENT.store(percent.clamp(75, 115), Ordering::Relaxed);
}

pub fn menu_scale() -> u32 {
    MENU_PERCENT.load(Ordering::Relaxed)
}

pub fn ask_overlay_opacity(percent: u32) {
    OPACITY.store(percent.clamp(40, 100), Ordering::Relaxed);
}

pub fn overlay_opacity() -> u32 {
    OPACITY.load(Ordering::Relaxed)
}

/// The screenshot notice's number while it shows at the top, 0 for none.
static NOTICE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
static NOTICE_COUNT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Shows a one-line notice at the top for `duration` (a screenshot was
/// saved). The shaders' progress owns that place while it shows, so no
/// notice goes over it.
pub fn notice(text: &str, duration: std::time::Duration) {
    if top_shown() && NOTICE.load(Ordering::Acquire) == 0 {
        return;
    }
    let number = NOTICE_COUNT.fetch_add(1, Ordering::AcqRel) + 1;
    NOTICE.store(number, Ordering::Release);
    show_progress(larp_overlay::Notice::Progress {
        headline: text.to_owned(),
        detail: None,
        done: None,
        warning: None,
    });
    let _ = std::thread::Builder::new().name("larp-notice".into()).spawn(move || {
        std::thread::sleep(duration);
        clear_notice_numbered(number);
    });
}

/// Hides the notice at once (before the next screenshot), and nothing else.
pub fn clear_notice() {
    clear_notice_numbered(NOTICE.load(Ordering::Acquire));
}

fn clear_notice_numbered(number: u64) {
    if number != 0 && NOTICE.compare_exchange(number, 0, Ordering::AcqRel, Ordering::Relaxed).is_ok() {
        hide_top();
    }
}

/// The shaders' progress took the top: the notice's timer must not hide it.
pub(crate) fn notice_replaced() {
    NOTICE.store(0, Ordering::Release);
}
