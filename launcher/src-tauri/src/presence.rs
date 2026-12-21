//! NullSQL: Discord Rich Presence for Grand Theft Auto VI.
//!
//! The launcher talks to the Discord client over its local IPC pipe
//! (`\\.\pipe\discord-ipc-N` on Windows, `discord-ipc-N` in the runtime
//! directory elsewhere). While the game runs, the status shows the game with
//! its time played; optionally the launcher itself shows too.
//!
//! The Discord application and its pictures are those of
//! GTA-VI-Rich-Presence by michaelpopi1 (GPL-3.0):
//! <https://github.com/michaelpopi1/GTA-VI-Rich-Presence>

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::presence_live::{self, Choices, Shown};

/// The "Grand Theft Auto VI" Discord application of GTA-VI-Rich-Presence.
pub(crate) const DEFAULT_APP_ID: &str = "1581823566062686361";
const FILE: &str = "nullsql-presence.json";
const POLL: Duration = Duration::from_secs(3);
const LARGE: &[&str] = &[
    "gtavi_1", "gtavi_2", "gtavi_3", "gtavi_4", "region_vice_city", "region_leonida_keys",
    "region_grassrivers", "region_port_gellhorn", "region_ambrosia", "region_mount_kalaga",
];
const SMALL: &[&str] = &["", "runner_vodka", "jason", "lucia", "together"];
const PROJECT_URL: &str = "https://github.com/nullsqldev/Vodka-Rework";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct Settings {
    pub enabled: bool,
    /// First line while playing.
    pub details: String,
    /// Second line while playing.
    pub state: String,
    pub large_image: String,
    pub small_image: String,
    pub show_time: bool,
    /// Show "In the launcher" while the launcher is open and the game is not.
    pub in_launcher: bool,
    /// A "Get VODKA NullSQL" button on the status.
    pub show_button: bool,
    pub app_id: String,
    /// Follow the game through VISE: place, vehicle, character, missions.
    pub auto: bool,
    /// The region's postcard as the big picture.
    pub auto_postcard: bool,
    /// Jason, Lucia or both as the badge and in the text.
    pub auto_character: bool,
    pub show_wanted: bool,
    pub show_speed: bool,
    pub kmh: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: true,
            details: "Exploring Leonida".into(),
            state: "VODKA · edited by NULLSQL".into(),
            large_image: "gtavi_1".into(),
            small_image: "runner_vodka".into(),
            show_time: true,
            in_launcher: false,
            show_button: false,
            app_id: DEFAULT_APP_ID.into(),
            auto: true,
            auto_postcard: true,
            auto_character: true,
            show_wanted: true,
            show_speed: false,
            kmh: true,
        }
    }
}

impl Settings {
    /// Keep what Discord accepts: known pictures, texts of 2 to 128 characters, a numeric id.
    pub(crate) fn clean(mut self) -> Self {
        fn text(value: &str, fallback: &str) -> String {
            let value: String = value.trim().chars().take(128).collect();
            if value.chars().count() < 2 { fallback.into() } else { value }
        }
        let defaults = Self::default();
        self.details = text(&self.details, &defaults.details);
        self.state = text(&self.state, &defaults.state);
        if !LARGE.contains(&self.large_image.as_str()) {
            self.large_image = defaults.large_image.clone();
        }
        if !SMALL.contains(&self.small_image.as_str()) {
            self.small_image = defaults.small_image.clone();
        }
        let id = self.app_id.trim();
        self.app_id = if !id.is_empty() && id.len() <= 24 && id.bytes().all(|b| b.is_ascii_digit()) {
            id.into()
        } else {
            defaults.app_id
        };
        self
    }
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    /// Connected to a Discord client.
    pub connected: bool,
    /// The Discord account the status shows on.
    pub user: Option<String>,
    /// The game is running.
    pub playing: bool,
    /// What is shown right now: "game", "launcher" or nothing.
    pub showing: Option<String>,
    pub error: Option<String>,
    /// VISE beside the runner: "missing", "no-script", "waiting" or "live".
    pub vise: String,
    /// The first line shown from the game, while it follows the game.
    pub live: Option<String>,
    /// The status Discord has now, for the tab's preview.
    pub activity: Option<Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct View {
    pub settings: Settings,
    pub status: Status,
}

struct Shared {
    path: PathBuf,
    settings: Mutex<Settings>,
    status: Mutex<Status>,
    wake: (Mutex<bool>, Condvar),
}

static SHARED: OnceLock<Arc<Shared>> = OnceLock::new();

fn load(path: &Path) -> Settings {
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Settings>(&bytes).ok())
        .unwrap_or_default()
        .clean()
}

/// Start the presence thread once, with its settings beside the launcher's.
pub(crate) fn start(base: &Path) {
    let path = base.join(FILE);
    let shared = Arc::new(Shared {
        settings: Mutex::new(load(&path)),
        path,
        status: Mutex::new(Status::default()),
        wake: (Mutex::new(false), Condvar::new()),
    });
    if SHARED.set(shared.clone()).is_err() {
        return;
    }
    let _ = std::thread::Builder::new().name("nullsql-presence".into()).spawn(move || run(&shared));
}

pub(crate) fn view() -> View {
    match SHARED.get() {
        Some(shared) => View {
            settings: shared.settings.lock().unwrap().clone(),
            status: shared.status.lock().unwrap().clone(),
        },
        None => View { settings: Settings::default(), status: Status { error: Some("not started".into()), ..Status::default() } },
    }
}

pub(crate) fn save(settings: Settings) -> Result<View, String> {
    let shared = SHARED.get().ok_or("Rich Presence is not started")?;
    let settings = settings.clean();
    let text = serde_json::to_vec_pretty(&settings).map_err(|e| e.to_string())?;
    let temp = shared.path.with_extension("json.tmp");
    std::fs::write(&temp, text).and_then(|()| std::fs::rename(&temp, &shared.path)).map_err(|e| e.to_string())?;
    *shared.settings.lock().unwrap() = settings;
    let (lock, signal) = &shared.wake;
    *lock.lock().unwrap() = true;
    signal.notify_all();
    Ok(view())
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// What the status should say, or `None` to clear it.
pub(crate) fn activity(settings: &Settings, playing_since: Option<u64>, launcher_since: u64, live: Option<&Shown>) -> Option<Value> {
    if !settings.enabled {
        return None;
    }
    let live = live.filter(|_| settings.auto && playing_since.is_some());
    let large = live
        .and_then(|l| l.postcard.as_deref())
        .filter(|_| settings.auto_postcard)
        .unwrap_or(&settings.large_image);
    let small = live
        .and_then(|l| l.character)
        .filter(|_| settings.auto_character)
        .unwrap_or(&settings.small_image);
    let mut assets = json!({ "large_image": large, "large_text": "Grand Theft Auto VI" });
    if !small.is_empty() {
        let text = match small {
            "jason" => "Jason",
            "lucia" => "Lucia",
            "together" => "Jason & Lucia",
            _ => "VODKA — edited by NULLSQL",
        };
        assets["small_image"] = json!(small);
        assets["small_text"] = json!(text);
    }
    let (details, state, since) = match (playing_since, live) {
        (Some(since), Some(live)) => (live.details.as_str(), live.state.as_deref().unwrap_or(settings.state.as_str()), since),
        (Some(since), None) => (settings.details.as_str(), settings.state.as_str(), since),
        (None, _) if settings.in_launcher => ("In the launcher", "Getting ready to play", launcher_since),
        (None, _) => return None,
    };
    let mut activity = json!({ "type": 0, "details": details, "state": state, "assets": assets });
    if settings.show_time {
        activity["timestamps"] = json!({ "start": since });
    }
    if settings.show_button {
        activity["buttons"] = json!([{ "label": "Get VODKA NullSQL", "url": PROJECT_URL }]);
    }
    Some(activity)
}

// ---- the IPC pipe ----

trait Pipe: Read + Write + Send {}
impl<T: Read + Write + Send> Pipe for T {}

fn open_pipe() -> Option<Box<dyn Pipe>> {
    for n in 0..10 {
        #[cfg(windows)]
        {
            let path = format!(r"\\.\pipe\discord-ipc-{n}");
            if let Ok(file) = std::fs::OpenOptions::new().read(true).write(true).open(path) {
                return Some(Box::new(file));
            }
        }
        #[cfg(unix)]
        {
            let mut dirs: Vec<PathBuf> = ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"]
                .iter()
                .filter_map(|key| std::env::var_os(key).map(PathBuf::from))
                .collect();
            dirs.push(PathBuf::from("/tmp"));
            let extra: Vec<PathBuf> = dirs
                .iter()
                .flat_map(|dir| [dir.join("app/com.discordapp.Discord"), dir.join(".flatpak/dev.vencord.Vesktop/xdg-run")])
                .collect();
            for dir in dirs.iter().chain(&extra) {
                if let Ok(stream) = std::os::unix::net::UnixStream::connect(dir.join(format!("discord-ipc-{n}"))) {
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
                    return Some(Box::new(stream));
                }
            }
        }
    }
    None
}

pub(crate) fn frame(op: u32, body: &Value) -> Vec<u8> {
    let data = body.to_string().into_bytes();
    let mut out = Vec::with_capacity(8 + data.len());
    out.extend_from_slice(&op.to_le_bytes());
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(&data);
    out
}

fn read_frame(pipe: &mut dyn Pipe) -> std::io::Result<(u32, Value)> {
    let mut head = [0u8; 8];
    pipe.read_exact(&mut head)?;
    let op = u32::from_le_bytes(head[..4].try_into().unwrap());
    let len = u32::from_le_bytes(head[4..].try_into().unwrap()) as usize;
    if len > 1 << 20 {
        return Err(std::io::Error::other("frame too large"));
    }
    let mut body = vec![0u8; len];
    pipe.read_exact(&mut body)?;
    Ok((op, serde_json::from_slice(&body).unwrap_or(Value::Null)))
}

struct Client {
    pipe: Box<dyn Pipe>,
    app_id: String,
    nonce: u64,
}

impl Client {
    fn connect(app_id: &str) -> Result<(Self, Option<String>), String> {
        let mut pipe = open_pipe().ok_or("Discord is not running")?;
        pipe.write_all(&frame(0, &json!({ "v": 1, "client_id": app_id }))).map_err(|e| e.to_string())?;
        let (op, ready) = read_frame(pipe.as_mut()).map_err(|e| e.to_string())?;
        if op != 1 || ready["evt"] != "READY" {
            let message = ready["message"].as_str().unwrap_or("Discord refused the connection").to_owned();
            return Err(message);
        }
        let user = ready["data"]["user"]["global_name"]
            .as_str()
            .or_else(|| ready["data"]["user"]["username"].as_str())
            .map(str::to_owned);
        Ok((Self { pipe, app_id: app_id.into(), nonce: 0 }, user))
    }

    fn set(&mut self, activity: Option<&Value>) -> Result<(), String> {
        self.nonce += 1;
        let mut args = json!({ "pid": std::process::id() });
        if let Some(activity) = activity {
            args["activity"] = activity.clone();
        }
        let body = json!({ "cmd": "SET_ACTIVITY", "args": args, "nonce": self.nonce.to_string() });
        self.pipe.write_all(&frame(1, &body)).map_err(|e| e.to_string())?;
        loop {
            let (op, reply) = read_frame(self.pipe.as_mut()).map_err(|e| e.to_string())?;
            if op == 2 {
                return Err("Discord closed the connection".into());
            }
            if reply["nonce"] == self.nonce.to_string() {
                return if reply["evt"] == "ERROR" {
                    Err(reply["data"]["message"].as_str().unwrap_or("Discord refused the status").to_owned())
                } else {
                    Ok(())
                };
            }
        }
    }
}

// ---- the game ----

/// The game is running, and the folder of its runner when it can be read.
#[cfg(windows)]
fn game_running() -> Option<Option<PathBuf>> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::Threading::{
        OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
    };
    use windows::core::PWSTR;
    // SAFETY: a snapshot handle we close; the entry size is set as required;
    // the process handle is closed and the name buffer outlives the call.
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return None };
        let mut entry = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut found = None;
        if Process32FirstW(snapshot, &mut entry).is_ok() {
            loop {
                let end = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..end]).to_ascii_lowercase();
                if name == "vodka.exe" || name == "game_scarlett_master.exe" {
                    let mut dir = None;
                    if let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, entry.th32ProcessID) {
                        let mut buffer = [0u16; 1024];
                        let mut len = buffer.len() as u32;
                        if QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut len).is_ok() {
                            dir = PathBuf::from(String::from_utf16_lossy(&buffer[..len as usize])).parent().map(Path::to_path_buf);
                        }
                        let _ = CloseHandle(process);
                    }
                    found = Some(dir);
                    break;
                }
                if Process32NextW(snapshot, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snapshot);
        found
    }
}

#[cfg(not(windows))]
fn game_running() -> Option<Option<PathBuf>> {
    std::fs::read_dir("/proc").into_iter().flatten().flatten().any(|entry| {
        std::fs::read(entry.path().join("cmdline")).is_ok_and(|cmd| {
            let cmd = String::from_utf8_lossy(&cmd).to_ascii_lowercase();
            cmd.contains("vodka.exe") || cmd.contains("game_scarlett_master.exe")
        })
    })
    .then_some(None)
}

/// Folders a runner may be in: the game's own, and the launcher's.
fn runner_dirs(game: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = game.map(Path::to_path_buf).into_iter().collect();
    if let Some(own) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf))
        && !dirs.contains(&own)
    {
        dirs.push(own);
    }
    dirs
}

fn run(shared: &Shared) {
    let launcher_since = now_secs();
    let mut client: Option<Client> = None;
    let mut playing_since: Option<u64> = None;
    let mut started: Option<SystemTime> = None;
    let mut sent: Option<Option<Value>> = None;
    loop {
        let settings = shared.settings.lock().unwrap().clone();
        let game = game_running();
        let playing = game.is_some();
        playing_since = match (playing, playing_since) {
            (true, None) => Some(now_secs()),
            (true, since) => since,
            (false, _) => None,
        };
        started = match (playing, started) {
            (true, None) => Some(SystemTime::now()),
            (true, at) => at,
            (false, _) => None,
        };
        let dirs = runner_dirs(game.flatten().as_deref());
        let (vise, live) = presence_live::read(&dirs, started);
        let choices = Choices { character: settings.auto_character, wanted: settings.show_wanted, speed: settings.show_speed, kmh: settings.kmh };
        let shown = live.as_ref().filter(|_| playing).map(|live| presence_live::describe(live, &choices));
        let wanted = activity(&settings, playing_since, launcher_since, shown.as_ref());
        if client.as_ref().is_some_and(|c| c.app_id != settings.app_id) {
            client = None;
            sent = None;
        }
        let mut error = None;
        // Connect only when something has to be shown or cleared.
        if client.is_none() && (wanted.is_some() || sent.as_ref().is_some_and(Option::is_some)) {
            match Client::connect(&settings.app_id) {
                Ok((c, user)) => {
                    client = Some(c);
                    sent = None;
                    shared.status.lock().unwrap().user = user;
                }
                Err(e) => error = Some(e),
            }
        }
        if let Some(c) = client.as_mut()
            && sent.as_ref() != Some(&wanted)
        {
            match c.set(wanted.as_ref()) {
                Ok(()) => sent = Some(wanted.clone()),
                Err(e) => {
                    error = Some(e);
                    client = None;
                    sent = None;
                }
            }
        }
        if wanted.is_none() && sent == Some(None) {
            // Cleared: let Discord go until there is something to show again.
            client = None;
        }
        {
            let mut status = shared.status.lock().unwrap();
            status.connected = client.is_some();
            status.playing = playing;
            status.showing = match (&sent, playing) {
                (Some(Some(_)), true) => Some("game".into()),
                (Some(Some(_)), false) => Some("launcher".into()),
                _ => None,
            };
            status.error = if wanted.is_some() { error } else { None };
            status.vise = vise.word().to_owned();
            status.activity = sent.clone().flatten();
            status.live = shown.as_ref().filter(|_| settings.auto).map(|s| s.details.clone());
            if !status.connected && status.error.is_some() {
                status.user = None;
            }
        }
        let (lock, signal) = &shared.wake;
        let mut woken = lock.lock().unwrap();
        if !*woken {
            woken = signal.wait_timeout(woken, POLL).unwrap().0;
        }
        *woken = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_are_cleaned_to_what_discord_accepts() {
        let s = Settings {
            details: " x ".into(),
            state: "a".repeat(300),
            large_image: "nope".into(),
            small_image: "jason".into(),
            app_id: "12ab".into(),
            ..Settings::default()
        }
        .clean();
        assert_eq!(s.details, Settings::default().details);
        assert_eq!(s.state.chars().count(), 128);
        assert_eq!(s.large_image, "gtavi_1");
        assert_eq!(s.small_image, "jason");
        assert_eq!(s.app_id, DEFAULT_APP_ID);
    }

    #[test]
    fn the_status_shows_the_game_then_the_launcher_or_nothing() {
        let s = Settings::default();
        let game = activity(&s, Some(100), 50, None).unwrap();
        assert_eq!(game["details"], "Exploring Leonida");
        assert_eq!(game["timestamps"]["start"], 100);
        assert_eq!(game["assets"]["small_image"], "runner_vodka");
        assert!(game.get("buttons").is_none());
        assert_eq!(activity(&s, None, 50, None), None);
        let launcher = activity(&Settings { in_launcher: true, show_time: false, show_button: true, ..s.clone() }, None, 50, None).unwrap();
        assert_eq!(launcher["details"], "In the launcher");
        assert!(launcher.get("timestamps").is_none());
        assert_eq!(launcher["buttons"][0]["url"], PROJECT_URL);
        assert_eq!(activity(&Settings { enabled: false, ..s }, Some(1), 1, None), None);
    }

    #[test]
    fn the_game_fills_the_status_when_it_follows_the_game() {
        let s = Settings::default();
        let live = Shown {
            details: "Driving a Banshee".into(),
            state: Some("Ocean Beach · Jason".into()),
            postcard: Some("region_vice_city".into()),
            character: Some("jason"),
        };
        let a = activity(&s, Some(1), 1, Some(&live)).unwrap();
        assert_eq!(a["details"], "Driving a Banshee");
        assert_eq!(a["state"], "Ocean Beach · Jason");
        assert_eq!(a["assets"]["large_image"], "region_vice_city");
        assert_eq!(a["assets"]["small_image"], "jason");
        // Without the choices, the player's own text and pictures stay.
        let off = Settings { auto: false, ..s.clone() };
        let a = activity(&off, Some(1), 1, Some(&live)).unwrap();
        assert_eq!(a["details"], s.details);
        assert_eq!(a["assets"]["large_image"], "gtavi_1");
        let no_pictures = Settings { auto_postcard: false, auto_character: false, ..s.clone() };
        let a = activity(&no_pictures, Some(1), 1, Some(&live)).unwrap();
        assert_eq!(a["details"], "Driving a Banshee");
        assert_eq!(a["assets"]["large_image"], "gtavi_1");
        assert_eq!(a["assets"]["small_image"], "runner_vodka");
    }

    #[test]
    fn frames_carry_the_op_and_length_little_endian() {
        let f = frame(1, &json!({ "a": 1 }));
        assert_eq!(&f[..4], &1u32.to_le_bytes());
        assert_eq!(u32::from_le_bytes(f[4..8].try_into().unwrap()) as usize, f.len() - 8);
    }
}
