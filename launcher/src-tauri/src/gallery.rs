//! The Gallery: the PNGs the runtime saves in the data directory's
//! screenshots folder (F12 in game, or the title's own photo mode).

use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use anyhow::{Context, Result, ensure};
use serde::Serialize;

use crate::config::Config;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Shot {
    pub name: String,
    pub path: PathBuf,
    pub bytes: u64,
    /// When the file was written, in milliseconds since 1970.
    pub taken_ms: u64,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Gallery {
    pub folder: PathBuf,
    pub shots: Vec<Shot>,
}

pub(crate) fn folder(config: &Config) -> Result<PathBuf> {
    let data = &config.paths.data_dir;
    ensure!(!data.as_os_str().is_empty(), "Choose the data directory in Settings → Folders first.");
    Ok(data.join("screenshots"))
}

/// Every PNG in the folder, newest first. A missing folder is an empty gallery.
pub(crate) fn list(folder: &Path) -> Result<Vec<Shot>> {
    let entries = match fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e).with_context(|| format!("Reading {}", folder.display())),
    };
    let mut shots: Vec<Shot> = entries
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| {
            let path = entry.path();
            let name = path.file_name()?.to_str()?.to_owned();
            if !is_shot_name(&name) {
                return None;
            }
            let meta = entry.metadata().ok().filter(|meta| meta.is_file())?;
            let taken_ms = meta
                .modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |since| since.as_millis() as u64);
            Some(Shot { name, path, bytes: meta.len(), taken_ms })
        })
        .collect();
    shots.sort_by(|a, b| b.taken_ms.cmp(&a.taken_ms).then_with(|| b.name.cmp(&a.name)));
    Ok(shots)
}

/// A plain PNG file name: no folder parts, so a name can never reach outside the gallery.
fn is_shot_name(name: &str) -> bool {
    !name.is_empty()
        && !name.contains(['/', '\\', ':'])
        && name != "."
        && name != ".."
        && name.to_ascii_lowercase().ends_with(".png")
}

/// The path of one shot, checked to be a PNG directly inside the folder.
pub(crate) fn shot_path(folder: &Path, name: &str) -> Result<PathBuf> {
    ensure!(is_shot_name(name), "Not a screenshot: {name}");
    let path = folder.join(name);
    ensure!(path.is_file(), "This screenshot no longer exists.");
    Ok(path)
}

pub(crate) fn delete(folder: &Path, name: &str) -> Result<()> {
    let path = shot_path(folder, name)?;
    fs::remove_file(&path).with_context(|| format!("Deleting {}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_only_pngs_newest_first_and_a_missing_folder_is_empty() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("screenshots");
        assert!(list(&dir).unwrap().is_empty());
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("old.png"), b"a").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(dir.join("new.PNG"), b"bb").unwrap();
        fs::write(dir.join("notes.txt"), b"x").unwrap();
        fs::create_dir(dir.join("folder.png")).unwrap();
        let shots = list(&dir).unwrap();
        let names: Vec<_> = shots.iter().map(|shot| shot.name.as_str()).collect();
        assert_eq!(names, ["new.PNG", "old.png"]);
        assert_eq!(shots[0].bytes, 2);
    }

    #[test]
    fn names_cannot_leave_the_folder_and_delete_removes_only_that_shot() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("screenshots");
        fs::create_dir(&dir).unwrap();
        fs::write(temp.path().join("outside.png"), b"x").unwrap();
        fs::write(dir.join("keep.png"), b"x").unwrap();
        fs::write(dir.join("gone.png"), b"x").unwrap();
        for bad in ["../outside.png", "..\\outside.png", "C:outside.png", "keep.txt", "", ".."] {
            assert!(delete(&dir, bad).is_err(), "{bad}");
        }
        assert!(temp.path().join("outside.png").exists());
        delete(&dir, "gone.png").unwrap();
        assert!(!dir.join("gone.png").exists());
        assert!(dir.join("keep.png").exists());
        assert!(delete(&dir, "gone.png").is_err());
    }
}
