//! The Repair page: read what the last game session wrote in launcher.log,
//! recognise every known error that keeps the game or one of its features
//! from working, and say which ones the launcher can repair by itself.
//! Crashes and freezes are left to the crash card and crashes.log.
//! Unknown errors are still listed, grouped by their wording, so nothing
//! the game reported is hidden.

use anyhow::{Context, Result};
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Severity {
    Blocking,
    Warning,
    Info,
}

/// A repair the page can run. The page maps each action to a command:
/// `pc:<id>` runs that PC fix, `setting:<key>=<value>` saves one setting,
/// `settings-clean` removes unknown lines, `runtimes` reinstalls the
/// components, `update` opens the update check, `report` copies diagnostics.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Fix {
    pub action: String,
    pub label: &'static str,
    pub admin: bool,
    pub reboot: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Finding {
    pub id: &'static str,
    pub severity: Severity,
    pub title: &'static str,
    pub detail: &'static str,
    /// What differs between findings of one rule (an import, a setting).
    pub subject: Option<String>,
    pub count: u32,
    pub sample: String,
    pub source: &'static str,
    pub fixes: Vec<Fix>,
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Report {
    pub findings: Vec<Finding>,
    /// The files read, with how many lines of each belonged to the last session.
    pub sources: Vec<(String, usize)>,
    pub session_found: bool,
    /// When the last session started (first game log time, UTC), so the page can
    /// keep hiding what was repaired after it until the next session.
    pub session_started: Option<String>,
}

/// The first `[stderr] 2026-12-19T15:00:41.130250Z` time of a session, up to the seconds.
pub(crate) fn session_started(session: &str) -> Option<String> {
    session.lines().find_map(|line| {
        let time = line.strip_prefix("[stderr] ")?.get(..19)?;
        let b = time.as_bytes();
        let ok = b.len() == 19 && b[4] == b'-' && b[7] == b'-' && b[10] == b'T' && b[13] == b':' && b[16] == b':'
            && b.iter().enumerate().all(|(i, c)| matches!(i, 4 | 7 | 10 | 13 | 16) || c.is_ascii_digit());
        ok.then(|| format!("{time}Z"))
    })
}

fn fix(action: impl Into<String>, label: &'static str) -> Fix {
    Fix { action: action.into(), label, admin: false, reboot: false }
}
fn admin_fix(action: &str, label: &'static str, reboot: bool) -> Fix {
    Fix { action: action.into(), label, admin: true, reboot }
}

/// What a rule recognised in one line.
struct Hit {
    subject: Option<String>,
}
fn about(subject: impl Into<String>) -> Option<Hit> {
    Some(Hit { subject: Some(subject.into()) })
}

struct Rule {
    id: &'static str,
    severity: Severity,
    title: &'static str,
    detail: &'static str,
    matches: fn(&str) -> Option<Hit>,
    fixes: fn(Option<&str>) -> Vec<Fix>,
}

fn none(_: Option<&str>) -> Vec<Fix> {
    Vec::new()
}

fn between<'a>(text: &'a str, start: &str, end: &str) -> Option<&'a str> {
    let from = text.find(start)? + start.len();
    let rest = &text[from..];
    Some(rest[..rest.find(end).unwrap_or(rest.len())].trim())
}

/// `dll!symbol` of an unimplemented import, from either form the engine writes.
pub(crate) fn import_of(line: &str) -> Option<String> {
    if let Some(import) = between(line, "unimplemented import ", " called")
        && import.contains('!')
        && !import.contains(' ')
    {
        return Some(import.to_owned());
    }
    if line.contains("unimplemented import: called") {
        let dll = between(line, "dll=", " ")?;
        let symbol = between(line, "symbol=", " ")?;
        return Some(format!("{dll}!{symbol}"));
    }
    None
}

/// Imports whose absence the game survives: online services and crash upload.
fn harmless_import(import: &str) -> bool {
    let dll = import.split('!').next().unwrap_or("").to_ascii_lowercase();
    ["xboxbvhbuilder", "bink", "amd_fidelityfx", "xgameruntime.thunks", "xsapi", "xcurl", "breakpad"]
        .iter()
        .any(|part| dll.contains(part))
}

fn missing_count(line: &str) -> Option<(String, u32)> {
    let rest = line.split("bound ").nth(1)?;
    let (name, counts) = rest.split_once(':')?;
    let missing = counts.trim().strip_suffix(" missing")?.rsplit(", ").next()?.trim().parse().ok()?;
    Some((name.trim().to_owned(), missing))
}

#[rustfmt::skip]
const RULES: &[Rule] = &[
    Rule { id: "http-init", severity: Severity::Blocking,
        title: "The game could not start its online HTTP client",
        detail: "libHttpClient.GDK.dll!HCInitialize is not available. The game stops when it calls it. A damaged or different game build is the usual cause: check the game files, then check for a VODKA update.",
        matches: |l| import_of(l).filter(|i| i.eq_ignore_ascii_case("libHttpClient.GDK.dll!HCInitialize")).and_then(about),
        fixes: |_| vec![fix("verify", "Check the game folder"), fix("update", "Check for an update")] },
    Rule { id: "import-trap", severity: Severity::Blocking,
        title: "The game called a function VODKA does not provide",
        detail: "VODKA stops the game when this function is called, so the crash happens at its cause. It cannot be added by a repair: check for an update, and send diagnostics if it stays.",
        matches: |l| if l.contains("returning 0") { None } else { import_of(l).filter(|i| !harmless_import(i)).and_then(about) },
        fixes: |_| vec![fix("update", "Check for an update"), fix("report", "Copy diagnostics")] },
    Rule { id: "import-soft", severity: Severity::Info,
        title: "A function the game asked for is missing, without harm",
        detail: "This part (online services, video, ray tracing helpers or crash upload) is not needed to play. Nothing to repair.",
        matches: |l| import_of(l).and_then(about),
        fixes: none },
    Rule { id: "missing-binds", severity: Severity::Info,
        title: "Some functions of a game component are not provided",
        detail: "Listed when the game starts. Most are never called. Only a crash naming one of them matters.",
        matches: |l| missing_count(l).filter(|(_, n)| *n > 0).and_then(|(name, n)| about(format!("{name} ({n})"))),
        fixes: none },
    Rule { id: "fg-hags", severity: Severity::Warning,
        title: "Frame generation needs hardware-accelerated GPU scheduling",
        detail: "DLSS frame generation is refused while this Windows option is off. Turning it on needs administrator approval and a restart.",
        matches: |l| (l.contains("Streamline") && l.contains("hardware scheduling")).then_some(Hit { subject: None }),
        fixes: |_| vec![admin_fix("pc:hags", "Turn on GPU scheduling", true)] },
    Rule { id: "fg-limit", severity: Severity::Warning,
        title: "Frame generation asked for more frames than DLSS accepts",
        detail: "Without the frame generation unlocker, this card accepts fewer generated frames than the setting asks, so DLSS refuses each frame's request. Turn the unlocker on to keep the high multiplier.",
        matches: |l| l.contains("numFramesToGenerate").then(|| about(between(l, "numFramesToGenerate (", ")").unwrap_or("?").to_owned())).flatten(),
        fixes: |_| vec![fix("launch:useMfgUnlocker=true", "Turn on the frame generation unlocker")] },
    Rule { id: "streamline", severity: Severity::Warning,
        title: "DLSS (Streamline) reported an error",
        detail: "NVIDIA's DLSS layer refused a request. If DLSS or frame generation misbehaves, update the driver and check the PC checks in System.",
        matches: |l| (l.contains("Streamline:") && l.contains("[error]")).then(|| about(l.rsplit(']').nth(1).map(|_| l.rsplit_once("us]").map_or("", |(_, m)| m)).unwrap_or("").chars().take(90).collect::<String>())).flatten(),
        fixes: |_| vec![fix("driver", "Get the latest driver")] },
    Rule { id: "commit-limit", severity: Severity::Blocking,
        title: "Windows ran out of virtual memory",
        detail: "The paging file is too small for the game. Let Windows manage it (administrator, then restart), and keep free space on the system drive.",
        matches: |l| { let l = l.to_ascii_lowercase(); (l.contains("commit limit") || l.contains("paging file is too small") || l.contains("os error 1455")).then_some(Hit { subject: None }) },
        fixes: |_| vec![admin_fix("pc:pagefile", "Let Windows manage the paging file", true)] },
    Rule { id: "out-of-memory", severity: Severity::Blocking,
        title: "Memory ran out",
        detail: "A memory request failed. Close heavy programs (browsers, recorders), lower textures, and let Windows manage the paging file.",
        matches: |l| { let lower = l.to_ascii_lowercase(); ((lower.contains("out of memory") || lower.contains("e_outofmemory") || l.contains("0x8007000E") || l.contains("0x8007000e")) && !lower.contains("commit limit")).then_some(Hit { subject: None }) },
        fixes: |_| vec![fix("setting:texture_detail=1 level down", "Lower textures one level"), admin_fix("pc:pagefile", "Let Windows manage the paging file", true)] },
    Rule { id: "foreign-shaders", severity: Severity::Warning,
        title: "Unknown files are in the shader-replace folder",
        detail: "Files that VODKA did not ship (from another mod or an old version) can replace shaders with wrong ones: missing effects, black screens or crashes.",
        matches: |l| (l.contains("foreign file") && l.contains("shader-replace")).then_some(Hit { subject: None }),
        fixes: |_| vec![fix("pc:shaders", "Remove the unknown files")] },
    Rule { id: "shader-refused", severity: Severity::Warning,
        title: "A replacement shader was refused",
        detail: "A file in shader-replace did not fit the game's shader. It is usually a leftover from another version.",
        matches: |l| l.contains("shader replacement refused").then_some(Hit { subject: None }),
        fixes: |_| vec![fix("pc:shaders", "Remove the unknown files")] },
    Rule { id: "pso-fail", severity: Severity::Warning,
        title: "Some shaders failed to compile",
        detail: "Preparing shaders again rebuilds them. A driver update can fix a compiler failure.",
        matches: |l| { let l = l.to_ascii_lowercase(); ((l.contains("pipeline") || l.contains("pso") || l.contains("shader")) && (l.contains("failed to compile") || l.contains("compile failed") || l.contains("compilation failed"))).then_some(Hit { subject: None }) },
        fixes: |_| vec![fix("shaders", "Prepare shaders again")] },
    Rule { id: "hdr-fallback", severity: Severity::Info,
        title: "HDR is on but Windows is not in HDR mode",
        detail: "The game falls back to normal colours. Turn on HDR in the Windows display settings, or turn HDR off here to stop the check.",
        matches: |l| (l.contains("HDR") && (l.contains("not in HDR mode") || l.contains("falling back"))).then_some(Hit { subject: None }),
        fixes: |_| vec![fix("setting:hdr=off", "Turn HDR off")] },
    Rule { id: "rr-gbuffer", severity: Severity::Info,
        title: "Ray Reconstruction found no ray traced image to clean",
        detail: "Ray Reconstruction only works while the game's ray tracing runs. In menus and loading screens this is normal; if it appears during play the option costs video memory for nothing.",
        matches: |l| (l.contains("Ray Reconstruction") && (l.contains("not yet seen") || l.contains("not bound") || l.contains("no G-buffer"))).then_some(Hit { subject: None }),
        fixes: |_| vec![fix("setting:ray_reconstruction=off", "Turn off Ray Reconstruction")] },
    Rule { id: "unknown-setting", severity: Severity::Warning,
        title: "settings.ini holds a line the game does not know",
        detail: "Usually a setting from another VODKA version. It is ignored, so it can hide a choice you think is applied. A copy of settings.ini is kept before removing it.",
        matches: |l| (l.contains("settings.ini") && l.contains("unknown")).then(|| about(between(l, "`", "`").unwrap_or("?").to_owned())).flatten(),
        fixes: |_| vec![fix("settings-clean", "Remove unknown lines")] },
    Rule { id: "bad-setting", severity: Severity::Warning,
        title: "settings.ini holds a value the game cannot read",
        detail: "The game uses the default for this setting. Choose it again in the launcher to rewrite it.",
        matches: |l| (l.contains("settings.ini") && (l.contains("invalid") || l.contains("cannot parse") || l.contains("not a number"))).then(|| about(between(l, "`", "`").unwrap_or("?").to_owned())).flatten(),
        fixes: |_| vec![fix("settings-clean", "Remove unreadable lines")] },
    Rule { id: "runtime-missing", severity: Severity::Blocking,
        title: "A Windows component is missing",
        detail: "A DLL the game or VODKA needs could not be loaded (Visual C++, DirectX, Agility SDK, Streamline). Reinstalling the components fixes it.",
        matches: |l| { let lower = l.to_ascii_lowercase(); ((lower.contains("vcruntime") || lower.contains("msvcp") || lower.contains("d3d12core") || lower.contains("dstorage") || lower.contains("agility") || lower.contains("sl.interposer")) && (lower.contains("not found") || lower.contains("os error 126") || lower.contains("cannot load") || lower.contains("failed to load") || lower.contains("missing"))).then_some(Hit { subject: None }) },
        fixes: |_| vec![fix("runtimes", "Reinstall the components")] },
    Rule { id: "d3d12-start", severity: Severity::Blocking,
        title: "Direct3D 12 could not start with what the game needs",
        detail: "The driver or the Agility SDK is too old or missing. Update the graphics driver and reinstall the components.",
        matches: |l| { let lower = l.to_ascii_lowercase(); (lower.contains("d3d12") && (lower.contains("createdevice") || lower.contains("enhanced barriers") || lower.contains("feature level")) && (lower.contains("fail") || lower.contains("unsupported"))).then_some(Hit { subject: None }) },
        fixes: |_| vec![fix("runtimes", "Reinstall the components")] },
    Rule { id: "archive", severity: Severity::Blocking,
        title: "The game could not read one of its files",
        detail: "A game archive is damaged or unreadable. Check the game files against your original copy and check the drive for errors.",
        matches: |l| ((l.contains("zlib (") && l.contains("archive=")) || l.contains("malformed image") || (l.contains(".rpf") && l.contains("fail"))).then(|| about(between(l, "archive=\"", "\"").unwrap_or("").to_owned())).flatten(),
        fixes: |_| vec![fix("verify", "Check the game folder")] },
    Rule { id: "image-load", severity: Severity::Blocking,
        title: "Windows refused to load the prepared game image",
        detail: "Often an antivirus that blocks the cached game image. Add the VODKA folder to its exclusions, then play again.",
        matches: |l| (l.contains("LoadLibraryExW(") && l.contains("larp-image-")).then_some(Hit { subject: None }),
        fixes: |_| vec![fix("report", "Copy diagnostics")] },
    Rule { id: "present", severity: Severity::Info,
        title: "Showing a frame did not fully succeed",
        detail: "Windows reported something other than success when a frame was shown, often while switching window mode or after Alt+Tab. Harmless once; frequent ones point to the driver or an overlay (recording, FPS counters).",
        matches: |l| l.contains("Present did not plainly succeed").then_some(Hit { subject: None }),
        fixes: none },
    Rule { id: "overlay-dll", severity: Severity::Info,
        title: "A program tried to inject into the game",
        detail: "A DLL from another program (overlay, recorder, RGB or antivirus tool) tried to load into the game and was kept out or noticed. If you have crashes, close that program while playing.",
        matches: |l| { let lower = l.to_ascii_lowercase(); ((lower.contains("injected") || lower.contains("foreign module") || lower.contains("unexpected module")) && lower.contains(".dll")).then_some(Hit { subject: None }) },
        fixes: none },
    Rule { id: "host-dll", severity: Severity::Info,
        title: "The game asked for a Windows DLL that VODKA keeps out",
        detail: "VODKA keeps some Windows DLLs away from the game on purpose. Nothing to repair.",
        matches: |l| l.contains("outside the host policy refused").then(|| about(l.rsplit(' ').next().unwrap_or("").to_owned())).flatten(),
        fixes: none },
    Rule { id: "regions", severity: Severity::Info,
        title: "The game and the graphics card shared a memory area unusually",
        detail: "VODKA noticed the game reading or writing memory the graphics card also uses, and handled it. Only a source of glitches if it shows up with missing or flickering objects.",
        matches: |l| l.contains("larp_gpu::regions").then_some(Hit { subject: None }),
        fixes: none },
    Rule { id: "series-s", severity: Severity::Info,
        title: "The Series S native mode is not available",
        detail: "The game runs with its Series X behaviour instead. Nothing to repair.",
        matches: |l| l.contains("Series S native mode unavailable").then_some(Hit { subject: None }),
        fixes: none },
    Rule { id: "mod-error", severity: Severity::Warning,
        title: "A mod reported an error",
        detail: "A mod failed to load or apply. Turn it off in Mods to check whether it causes the problem.",
        matches: |l| { let lower = l.to_ascii_lowercase(); (lower.contains("mod") && lower.contains(" error") && (lower.contains("mods:") || lower.contains("larp_mods") || lower.contains("mod ")) ).then_some(Hit { subject: None }) },
        fixes: |_| vec![fix("mods", "Open Mods")] },
];

/// Strip the parts that change between two lines of one message.
pub(crate) fn template(line: &str) -> String {
    let body = line.find(" ERROR ").or_else(|| line.find("error:")).map_or(line, |at| &line[at..]);
    let mut out = String::with_capacity(body.len());
    let mut last_digit = false;
    for c in body.chars().take(160) {
        if c.is_ascii_hexdigit() && (c.is_ascii_digit() || last_digit) {
            if !last_digit {
                out.push('#');
            }
            last_digit = true;
        } else {
            last_digit = false;
            out.push(c);
        }
    }
    out.trim().to_owned()
}

/// Crashes, freezes and stutters: the crash card and crashes.log cover them, not this page.
pub(crate) fn is_crash(line: &str) -> bool {
    const WORDS: [&str; 14] = [
        "unhandled exception", "device removed", "landing at the removal", "device removal", "GPU failure",
        "DEVICE_REMOVED", "DEVICE_HUNG", "0x887A0005", "0x887a0005", "panicked at", "watchdog", "stall:", "hitch:",
        "breadcrumbs",
    ];
    WORDS.iter().any(|word| line.contains(word))
}

fn is_error(line: &str) -> bool {
    line.contains(" ERROR ") || line.starts_with("error:") || line.starts_with("Error:") || line.contains("] Error:")
}

#[derive(Default)]
pub(crate) struct Scan {
    found: BTreeMap<(usize, Option<String>), Finding>,
    other: BTreeMap<String, (u32, String)>,
}

impl Scan {
    pub(crate) fn line(&mut self, raw: &str, source: &'static str) {
        let line = raw
            .strip_prefix("[stderr] ")
            .or_else(|| raw.strip_prefix("[stdout] "))
            .unwrap_or(raw)
            .trim_end();
        let text = line.split_once("title said: ").map_or(line, |(_, said)| said);
        if is_crash(text) {
            return;
        }
        for (index, rule) in RULES.iter().enumerate() {
            if let Some(hit) = (rule.matches)(text) {
                let entry = self.found.entry((index, hit.subject.clone())).or_insert_with(|| Finding {
                    id: rule.id,
                    severity: rule.severity,
                    title: rule.title,
                    detail: rule.detail,
                    fixes: (rule.fixes)(hit.subject.as_deref()),
                    subject: hit.subject,
                    count: 0,
                    sample: text.chars().take(300).collect(),
                    source,
                });
                entry.count += 1;
                return;
            }
        }
        if is_error(text) {
            let entry = self.other.entry(template(text)).or_insert_with(|| (0, text.chars().take(300).collect()));
            entry.0 += 1;
        }
    }

    pub(crate) fn finish(self) -> Vec<Finding> {
        let mut out: Vec<Finding> = self.found.into_values().collect();
        // Info findings that repeat by rule (host DLLs) are folded into one.
        let mut others: Vec<_> = self.other.into_values().collect();
        others.sort_by(|a, b| b.0.cmp(&a.0));
        for (count, sample) in others.into_iter().take(12) {
            out.push(Finding {
                id: "other-error",
                severity: Severity::Warning,
                title: "An error with no known repair",
                detail: "VODKA does not recognise this error yet. If the game misbehaves, copy diagnostics and send them with a description.",
                subject: None,
                count,
                sample,
                source: "launcher.log",
                fixes: vec![fix("report", "Copy diagnostics")],
            });
        }
        out.sort_by(|a, b| a.severity.cmp(&b.severity).then(b.count.cmp(&a.count)));
        out
    }
}

/// The lines of the last game session: from the last Play start to the end.
pub(crate) fn last_session(text: &str) -> Option<&str> {
    let start = text.rfind("[launcher] Play • ")?;
    Some(&text[start..])
}

fn read_lossy(path: &Path) -> Option<String> {
    fs::read(path).ok().map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
}

pub(crate) fn scan(base: &Path, data_dir: &Path) -> Report {
    let mut report = Report::default();
    let mut scan = Scan::default();
    let logs = base.join("logs");
    let current = read_lossy(&logs.join("launcher.log")).unwrap_or_default();
    let previous;
    let session = match last_session(&current) {
        Some(session) => Some(session),
        None => {
            previous = read_lossy(&logs.join("launcher.log.1")).unwrap_or_default();
            last_session(&previous)
        }
    };
    report.session_found = session.is_some();
    report.session_started = session.and_then(session_started);
    if let Some(session) = session {
        let mut lines = 0;
        for line in session.lines() {
            scan.line(line, "launcher.log");
            lines += 1;
        }
        report.sources.push(("launcher.log".into(), lines));
    }
    // settings.ini itself: a line the game does not know, even before a session reads it.
    if let Ok(text) = fs::read_to_string(crate::settings::path(data_dir)) {
        let known: std::collections::HashSet<&str> = crate::settings::known_keys().collect();
        let (_, unknown) = keep_known(&text, |key| known.contains(key));
        for key in &unknown {
            scan.line(&format!("settings.ini: unknown key `{key}`"), "settings.ini");
        }
        report.sources.push(("settings.ini".into(), text.lines().count()));
    }
    report.findings = scan.finish();
    report
}

/// Remove the lines of settings.ini the launcher does not know, after a copy.
pub(crate) fn clean_settings(data_dir: &Path) -> Result<String> {
    let path = crate::settings::path(data_dir);
    let text = fs::read_to_string(&path).with_context(|| format!("Reading {}", path.display()))?;
    let known: std::collections::HashSet<&str> = crate::settings::known_keys().collect();
    let (kept, removed) = keep_known(&text, |key| known.contains(key));
    if removed.is_empty() {
        return Ok("settings.ini has no unknown lines.".into());
    }
    let backup = path.with_extension("ini.bak");
    fs::copy(&path, &backup).with_context(|| format!("Copying {}", backup.display()))?;
    fs::write(&path, kept).with_context(|| format!("Writing {}", path.display()))?;
    Ok(format!("Removed {} line(s): {}. A copy is in settings.ini.bak.", removed.len(), removed.join(", ")))
}

pub(crate) fn keep_known(text: &str, known: impl Fn(&str) -> bool) -> (String, Vec<String>) {
    let mut removed = Vec::new();
    let mut kept = String::with_capacity(text.len());
    for line in text.split_inclusive('\n') {
        let trimmed = line.trim();
        let key = (!trimmed.starts_with([';', '#', '['])).then(|| trimmed.split_once('=')).flatten().map(|(k, _)| k.trim());
        match key {
            Some(key) if !key.is_empty() && !known(key) => removed.push(key.to_owned()),
            _ => kept.push_str(line),
        }
    }
    (kept, removed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn findings(lines: &[&str]) -> Vec<Finding> {
        let mut scan = Scan::default();
        for line in lines {
            scan.line(line, "test");
        }
        scan.finish()
    }

    #[test]
    fn imports_are_read_from_both_forms_and_classified() {
        assert_eq!(import_of("larp: unimplemented import libHttpClient.GDK.dll!HCInitialize called").as_deref(), Some("libHttpClient.GDK.dll!HCInitialize"));
        assert_eq!(
            import_of("[stderr] 2026 ERROR larp_loader::thunks: unimplemented import: called dll=libHttpClient.GDK.dll symbol=HCInitialize ").as_deref(),
            Some("libHttpClient.GDK.dll!HCInitialize")
        );
        let found = findings(&[
            "[stderr] x ERROR larp_loader::thunks: unimplemented import: called dll=libHttpClient.GDK.dll symbol=HCInitialize ",
            "larp: unimplemented import libHttpClient.GDK.dll!HCInitialize called",
            "larp: unimplemented import foo.dll!Bar called",
            "WARN larp_loader::thunks: unimplemented import: called, returning 0 dll=xboxbvhbuilder.dll symbol=Build ",
        ]);
        let ids: Vec<_> = found.iter().map(|f| (f.id, f.count)).collect();
        assert_eq!(ids, [("http-init", 2), ("import-trap", 1), ("import-soft", 1)]);
        assert!(found[0].fixes.iter().any(|f| f.action == "update"));
    }

    #[test]
    fn real_log_lines_find_their_rule_and_repair() {
        let found = findings(&[
            "[launcher] Warning: found 2 foreign file(s) in shader-replace",
            "[launcher] GPU failure (0x887A0005). Check the driver and settings.",
            "[stderr] 2026 ERROR larp_gpu::host: host GPU device removed after 11 submissions",
            "[stderr] 2026 ERROR larp_gpu::host: landing at the removal, submission 945884",
            "[stderr] 2026 WARN larp_gpu::host: hitch: frame interval exceeded threshold dt_ms=591.8",
            "larp: unhandled exception 0xc0000005 at nvwgf2umx.dll+0x4606d3 (read 0x444: nothing mapped there)",
            "[stderr] 2026 WARN larp_hle::settings: settings: C:\\x\\settings.ini line 12: unknown key `neural_rendering`, ignored",
            "[stderr] 2026 WARN larp_gpu: HDR: Windows display is not in HDR mode; falling back to SDR",
            "stall: no frame begun for 20 s (frame 160369)",
            "[stdout] bound          game.exe: 10 hle, 2 host, 0 title, 3 missing",
            "[stdout] bound          other.dll: 10 hle, 2 host, 0 title, 0 missing",
            "[stderr] 2026 ERROR larp_gpu::thing: queue 17 lost at 0x7ff12",
            "[stderr] 2026 ERROR larp_gpu::thing: queue 18 lost at 0x7ff99",
        ]);
        let get = |id: &str| found.iter().find(|f| f.id == id).unwrap_or_else(|| panic!("{id} not found"));
        assert_eq!(get("foreign-shaders").fixes[0].action, "pc:shaders");
        // Crashes, freezes and stutters are not listed, not even as unknown errors.
        for gone in ["device-removed", "driver-crash", "long-stall", "hitch"] {
            assert!(found.iter().all(|f| f.id != gone), "{gone}");
        }
        assert!(found.iter().all(|f| !f.sample.contains("exception") && !f.sample.contains("removed")));
        assert_eq!(get("unknown-setting").subject.as_deref(), Some("neural_rendering"));
        assert_eq!(get("hdr-fallback").fixes[0].action, "setting:hdr=off");
        assert_eq!(get("missing-binds").subject.as_deref(), Some("game.exe (3)"));
        assert_eq!(found.iter().filter(|f| f.id == "missing-binds").count(), 1);
        // Two unknown errors that differ only by numbers make one group.
        assert_eq!(get("other-error").count, 2);
        assert!(found.windows(2).all(|w| w[0].severity <= w[1].severity));
    }

    #[test]
    fn the_last_session_starts_at_the_last_play() {
        let log = "[launcher] Play • a\nold error\n[launcher] Play • b\nnew\n";
        assert_eq!(last_session(log), Some("[launcher] Play • b\nnew\n"));
        assert_eq!(last_session("nothing"), None);
    }

    #[test]
    fn unknown_settings_lines_are_removed_and_the_rest_kept() {
        let (kept, removed) = keep_known("; c\n[s]\nhdr = on\nold_key = 1\n\nfg=x6\r\n", |k| k == "hdr" || k == "fg");
        assert_eq!(kept, "; c\n[s]\nhdr = on\n\nfg=x6\r\n");
        assert_eq!(removed, ["old_key"]);
    }
}

#[cfg(test)]
mod nullsql_session_tests {
    #[test]
    fn session_start_is_the_first_game_time() {
        let text = "[launcher] Play • x
[stderr] noise
[stderr] 2026-12-19T15:00:41.130250Z  INFO a
[stderr] 2026-12-19T15:01:00.0Z b";
        assert_eq!(super::session_started(text).as_deref(), Some("2026-12-19T15:00:41Z"));
        assert_eq!(super::session_started("[launcher] Play • x"), None);
    }
}
