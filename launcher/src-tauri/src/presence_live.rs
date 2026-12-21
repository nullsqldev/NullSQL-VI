//! NullSQL: live game data for the Discord status, from VISE.
//!
//! GTA-VI-Rich-Presence's script (`discord_rpc.luau`, shipped as `nullsql_discord.luau`) (michaelpopi1, GPL-3.0) runs in
//! the game under VISE and writes what the player is doing to
//! `scripts/.data/nullsql_discord.json` beside the runner. Here that snapshot is
//! read and turned into the two lines and pictures of the status, with that
//! project's map regions, places and vehicle names (`data/rich-presence`).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime};

use serde_json::Value;

const REGIONS: &str = include_str!("../data/rich-presence/map_regions.json");
const PLACES: &str = include_str!("../data/rich-presence/places.json");
const VEHICLES: &str = include_str!("../data/rich-presence/vehicles.json");

/// Past this age the snapshot no longer describes the game (VISE stops while paused).
const PAUSED_AFTER: Duration = Duration::from_secs(9);
const STALE_AFTER: Duration = Duration::from_secs(120);

struct Region {
    name: String,
    postcard: String,
    bbox: [f64; 4],
    poly: Vec<(f64, f64)>,
}

struct Place {
    name: String,
    tier: i64,
    at: (f64, f64, f64),
}

struct Data {
    regions: Vec<Region>,
    places: Vec<Place>,
    vehicles: HashMap<String, (String, String)>,
}

fn data() -> &'static Data {
    static DATA: OnceLock<Data> = OnceLock::new();
    DATA.get_or_init(|| {
        let f = |v: &Value| v.as_f64().unwrap_or(0.0);
        let regions = serde_json::from_str::<Vec<Value>>(REGIONS)
            .unwrap_or_default()
            .iter()
            .filter_map(|r| {
                let b = r.get(3)?.as_array()?;
                let poly: Vec<(f64, f64)> = r.get(4)?.as_array()?.iter().filter_map(|p| Some((f(p.get(0)?), f(p.get(1)?)))).collect();
                let name = r.get(0)?.as_str()?.to_owned();
                (b.len() >= 4 && poly.len() >= 3).then(|| Region {
                    name,
                    postcard: r.get(2).and_then(Value::as_str).unwrap_or_default().to_owned(),
                    bbox: [f(&b[0]), f(&b[1]), f(&b[2]), f(&b[3])],
                    poly,
                })
            })
            .collect();
        let places = serde_json::from_str::<Vec<Value>>(PLACES)
            .unwrap_or_default()
            .iter()
            .filter_map(|p| {
                Some(Place {
                    name: p.get(0)?.as_str()?.to_owned(),
                    tier: p.get(1)?.as_i64()?,
                    at: (f(p.get(2)?), f(p.get(3)?), f(p.get(4)?)),
                })
            })
            .collect();
        let vehicles = serde_json::from_str::<HashMap<String, Vec<String>>>(VEHICLES)
            .unwrap_or_default()
            .into_iter()
            .filter_map(|(hash, v)| Some((hash.trim().to_ascii_uppercase(), (v.first()?.clone(), v.get(1).cloned().unwrap_or_else(|| "Driving".into())))))
            .collect();
        Data { regions, places, vehicles }
    })
}

fn inside(x: f64, y: f64, poly: &[(f64, f64)]) -> bool {
    let mut inside = false;
    let mut j = poly.len() - 1;
    for i in 0..poly.len() {
        let ((xi, yi), (xj, yj)) = (poly[i], poly[j]);
        if (yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// The official region at (x, y) and its postcard key.
pub(crate) fn region_at(x: f64, y: f64) -> Option<(&'static str, &'static str)> {
    data().regions.iter().find_map(|r| {
        let [min_x, max_x, min_y, max_y] = r.bbox;
        (min_x <= x && x <= max_x && min_y <= y && y <= max_y && inside(x, y, &r.poly)).then_some((r.name.as_str(), r.postcard.as_str()))
    })
}

/// The nearest named place within reach: safehouses first, then shops and venues, then landmarks.
pub(crate) fn place_at(x: f64, y: f64, z: f64, reach: f64) -> Option<&'static str> {
    let mut best: Option<(f64, &str)> = None;
    for p in &data().places {
        let (dx, dy) = (x - p.at.0, y - p.at.1);
        let limit = if p.tier == 1 { reach } else { reach.min(28.0) };
        let d2 = dx * dx + dy * dy;
        if d2 > limit * limit || (z - p.at.2).abs() > 16.0 {
            continue;
        }
        let score = d2.sqrt() + (p.tier - 1) as f64 * 6.0;
        if best.is_none_or(|(s, _)| score < s) {
            best = Some((score, p.name.as_str()));
        }
    }
    best.map(|(_, name)| name)
}

fn vehicle(model: &str) -> Option<&'static (String, String)> {
    data().vehicles.get(&model.trim().to_ascii_uppercase())
}

fn article(name: &str) -> &'static str {
    let first = name.trim_start_matches(['\'', '"']).chars().next().unwrap_or('x').to_ascii_lowercase();
    // '90 Elegy reads "a '90 Elegy"; numbers read as words starting with a consonant, but 8 and 11/18 do not.
    if name.starts_with('\'') || name.starts_with('8') {
        return if name.starts_with('8') { "an" } else { "a" };
    }
    if "aeiou".contains(first) { "an" } else { "a" }
}

/// "Driving a Banshee", "Boating in an Airboat", "Flying a Maverick".
pub(crate) fn vehicle_phrase(verb: &str, name: &str) -> String {
    match verb {
        "Boating" => format!("Boating in {} {name}", article(name)),
        _ => format!("{verb} {} {name}", article(name)),
    }
}

/// Where VISE keeps the script's snapshot, beside each runner that may be in use.
pub(crate) fn snapshot_paths(runner_dirs: &[PathBuf]) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    for dir in runner_dirs {
        let path = dir.join("scripts").join(".data").join("nullsql_discord.json");
        if !out.contains(&path) {
            out.push(path);
        }
    }
    out
}

/// What the tab shows about VISE.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Vise {
    /// No VISE next to the runner.
    Missing,
    /// VISE is there, not the Rich Presence script.
    NoScript,
    /// Both there, nothing written for this game session yet.
    Waiting,
    Live,
}

impl Vise {
    pub(crate) fn word(self) -> &'static str {
        match self {
            Self::Missing => "missing",
            Self::NoScript => "no-script",
            Self::Waiting => "waiting",
            Self::Live => "live",
        }
    }
}

/// VISE's state beside the runner, and the snapshot of this game session if there is one.
pub(crate) fn read(runner_dirs: &[PathBuf], since: Option<SystemTime>) -> (Vise, Option<Value>) {
    let mut vise = Vise::Missing;
    for dir in runner_dirs {
        if dir.join("vise_core.dll").is_file() || dir.join("libvise_core.so").is_file() {
            vise = vise.max_with(Vise::NoScript);
            if dir.join("scripts").join("nullsql_discord.luau").is_file() {
                vise = vise.max_with(Vise::Waiting);
            }
        }
    }
    for path in snapshot_paths(runner_dirs) {
        if let Some(live) = snapshot(&path, since) {
            return (Vise::Live, Some(live));
        }
    }
    (vise, None)
}

impl Vise {
    fn rank(self) -> u8 {
        match self {
            Self::Missing => 0,
            Self::NoScript => 1,
            Self::Waiting => 2,
            Self::Live => 3,
        }
    }
    fn max_with(self, other: Self) -> Self {
        if other.rank() > self.rank() { other } else { self }
    }
}

fn snapshot(path: &Path, since: Option<SystemTime>) -> Option<Value> {
    let modified = std::fs::metadata(path).and_then(|m| m.modified()).ok()?;
    // Older than this game session: last session's snapshot.
    if since.is_some_and(|since| modified + Duration::from_secs(5) < since) {
        return None;
    }
    let age = SystemTime::now().duration_since(modified).unwrap_or_default();
    if age > STALE_AFTER {
        return None;
    }
    let raw: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    let store = ["values", "entries", "data"]
        .iter()
        .find_map(|key| raw.get(key).filter(|v| v.get("live").is_some()))
        .unwrap_or(&raw);
    let mut live = store.get("live")?.clone();
    if live.get("active") == Some(&Value::Bool(false)) || live.get("demo") == Some(&Value::Bool(true)) {
        return None;
    }
    let busy = |key: &str| live.get(key).and_then(Value::as_bool).unwrap_or(false);
    if age > PAUSED_AFTER && busy("online") && !busy("loading") && !busy("initial_loading") {
        live["paused"] = Value::Bool(true);
    }
    Some(live)
}

/// What to show, from the snapshot and the player's choices.
#[derive(Debug, PartialEq)]
pub(crate) struct Shown {
    pub details: String,
    pub state: Option<String>,
    /// A region postcard (`region_*`) for the big picture.
    pub postcard: Option<String>,
    /// `jason`, `lucia` or `together` for the badge.
    pub character: Option<&'static str>,
}

pub(crate) struct Choices {
    pub character: bool,
    pub wanted: bool,
    pub speed: bool,
    pub kmh: bool,
}

fn postcard_key(key: &str) -> Option<String> {
    matches!(key, "vice_city" | "leonida_keys" | "grassrivers" | "port_gellhorn" | "ambrosia" | "mount_kalaga").then(|| format!("region_{key}"))
}

fn short_place(place: &str) -> &str {
    place.split(" - ").next().unwrap_or(place).trim()
}

pub(crate) fn describe(live: &Value, choices: &Choices) -> Shown {
    let text = |key: &str| live.get(key).and_then(Value::as_str).map(str::trim).unwrap_or_default();
    let flag = |key: &str| live.get(key).and_then(Value::as_bool).unwrap_or(false);
    let num = |key: &str| live.get(key).and_then(Value::as_f64).unwrap_or(0.0);
    let online = flag("online");

    if !online || flag("initial_loading") {
        return Shown { details: "Main Menu / Loading".into(), state: None, postcard: None, character: None };
    }
    if flag("loading") {
        return Shown { details: "Loading Screen".into(), state: None, postcard: None, character: None };
    }

    let (x, y, z) = (num("x"), num("y"), num("z"));
    let (mut region, mut postcard) = (text("region").to_owned(), None);
    if (x != 0.0 || y != 0.0)
        && let Some((name, key)) = region_at(x, y)
    {
        region = name.to_owned();
        postcard = postcard_key(key);
    }
    let in_vehicle = flag("in_vehicle");
    let speed_mph = num("speed_mph");
    let place = if !in_vehicle { place_at(x, y, z, 35.0) } else if speed_mph <= 2.0 { place_at(x, y, z, 14.0) } else { None };
    let character = match text("protagonist") {
        _ if flag("together") => Some("together"),
        "Jason" => Some("jason"),
        "Lucia" => Some("lucia"),
        _ => None,
    };
    let at = |what: &str| match (place, region.is_empty()) {
        (Some(place), _) => format!("{what} at {}", short_place(place)),
        (None, false) => format!("{what} in {region}"),
        (None, true) => what.to_owned(),
    };
    let minigame = text("minigame");
    let activity = text("activity");
    let vehicle = in_vehicle.then(|| vehicle(text("vehicle_model"))).flatten();

    let details = if flag("paused") {
        "In Menu".to_owned()
    } else if flag("switching_char") {
        "Switching Characters".to_owned()
    } else if flag("wasted") {
        at("Wasted")
    } else if flag("busted") {
        at("Busted")
    } else if flag("in_shootout") {
        at("In a Shootout")
    } else if flag("in_melee") {
        at("In a Fight")
    } else if !minigame.is_empty() {
        minigame.to_owned()
    } else if flag("in_mission") {
        if region.is_empty() { "On a Mission".to_owned() } else { format!("On a Mission in {region}") }
    } else if flag("on_call") {
        at("On a Phone Call")
    } else if let Some((name, verb)) = vehicle {
        vehicle_phrase(verb, name)
    } else if in_vehicle {
        "Driving".to_owned()
    } else if !activity.is_empty() {
        activity.to_owned()
    } else if let Some(place) = place {
        format!("At {}", short_place(place))
    } else if !region.is_empty() {
        format!("Exploring {region}")
    } else {
        "Exploring Leonida".to_owned()
    };

    let mut parts: Vec<String> = Vec::new();
    if !region.is_empty() && !details.contains(&region) {
        parts.push(region.clone());
    }
    if choices.character
        && let Some(c) = character
    {
        parts.push(match c { "together" => "Jason & Lucia", "jason" => "Jason", _ => "Lucia" }.to_owned());
    }
    let wanted = num("wanted_level") as i64;
    if choices.wanted && wanted > 0 {
        parts.push("★".repeat(wanted.clamp(1, 5) as usize));
    }
    if choices.speed && in_vehicle && speed_mph >= 5.0 {
        parts.push(if choices.kmh { format!("{} km/h", num("speed_kph").round() as i64) } else { format!("{} mph", speed_mph.round() as i64) });
    }
    let state = (!parts.is_empty()).then(|| parts.join(" · "));
    Shown { details, state, postcard, character }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const ALL: Choices = Choices { character: true, wanted: true, speed: true, kmh: true };

    #[test]
    fn the_map_data_loads() {
        assert!(data().regions.len() >= 150);
        assert!(data().places.len() >= 2000);
        assert!(data().vehicles.len() >= 300);
    }

    #[test]
    fn a_point_inside_a_region_finds_it_and_its_postcard() {
        // Salton Memorial Island's polygon holds its own bounding-box centre.
        let (name, key) = region_at(820.0, 960.0).unwrap();
        assert_eq!((name, key), ("Salton Memorial Island", "vice_city"));
        assert_eq!(region_at(1.0e6, 1.0e6), None);
    }

    #[test]
    fn vehicles_read_as_phrases() {
        assert_eq!(vehicle_phrase("Driving", "Banshee"), "Driving a Banshee");
        assert_eq!(vehicle_phrase("Boating", "Airboat 09"), "Boating in an Airboat 09");
        assert_eq!(vehicle_phrase("Driving", "'90 Elegy"), "Driving a '90 Elegy");
        let (name, verb) = vehicle("0xa10bb1f7eda7d841").unwrap();
        assert_eq!((name.as_str(), verb.as_str()), ("Streamer 216-C", "Flying"));
    }

    #[test]
    fn the_status_follows_the_game() {
        let base = json!({ "online": true, "protagonist": "Lucia", "x": 820.0, "y": 960.0, "z": 0.0 });
        let shown = describe(&base, &ALL);
        assert_eq!(shown.postcard.as_deref(), Some("region_vice_city"));
        assert_eq!(shown.character, Some("lucia"));
        assert!(shown.state.as_deref().unwrap().contains("Lucia"), "{shown:?}");

        let mut driving = base.clone();
        driving["in_vehicle"] = json!(true);
        driving["vehicle_model"] = json!("0xA10BB1F7EDA7D841");
        driving["speed_mph"] = json!(62.0);
        driving["speed_kph"] = json!(99.8);
        driving["wanted_level"] = json!(3);
        let shown = describe(&driving, &ALL);
        assert_eq!(shown.details, "Flying a Streamer 216-C");
        assert_eq!(shown.state.as_deref(), Some("Salton Memorial Island · Lucia · ★★★ · 100 km/h"));

        let mut mission = base.clone();
        mission["in_mission"] = json!(true);
        assert_eq!(describe(&mission, &ALL).details, "On a Mission in Salton Memorial Island");

        assert_eq!(describe(&json!({ "online": false }), &ALL).details, "Main Menu / Loading");
        let mut paused = base;
        paused["paused"] = json!(true);
        assert_eq!(describe(&paused, &ALL).details, "In Menu");
    }

    #[test]
    fn the_choices_drop_their_parts() {
        let live = json!({ "online": true, "protagonist": "Jason", "wanted_level": 2, "region": "Hamlet" });
        let none = Choices { character: false, wanted: false, speed: false, kmh: false };
        let shown = describe(&live, &none);
        assert_eq!(shown.details, "Exploring Hamlet");
        assert_eq!(shown.state, None);
    }

    #[test]
    fn only_a_snapshot_of_this_session_counts() {
        let dir = std::env::temp_dir().join(format!("nullsql-rp-{}", std::process::id()));
        let data = dir.join("scripts").join(".data");
        std::fs::create_dir_all(&data).unwrap();
        std::fs::write(dir.join("vise_core.dll"), b"").unwrap();
        assert_eq!(read(std::slice::from_ref(&dir), None).0, Vise::NoScript);
        std::fs::write(dir.join("scripts").join("nullsql_discord.luau"), b"").unwrap();
        assert_eq!(read(std::slice::from_ref(&dir), None).0, Vise::Waiting);
        std::fs::write(data.join("nullsql_discord.json"), br#"{"live":{"active":true,"online":true,"region":"Hamlet"}}"#).unwrap();
        let (vise, live) = read(std::slice::from_ref(&dir), Some(SystemTime::now() - Duration::from_secs(60)));
        assert_eq!(vise, Vise::Live);
        assert_eq!(live.unwrap()["region"], "Hamlet");
        // A game started after the snapshot was written does not use it.
        assert_eq!(read(std::slice::from_ref(&dir), Some(SystemTime::now() + Duration::from_secs(60))).0, Vise::Waiting);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
