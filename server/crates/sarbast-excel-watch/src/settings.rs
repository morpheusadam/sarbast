//! Persisted watcher settings (app settings file, JSON, atomic write).
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::Path;

/// What survives an app restart: the chosen Live Excel Folder and whether watching is switched on.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WatchSettings {
    pub folder: Option<String>,
    pub enabled: bool,
}

impl WatchSettings {
    /// A missing or unreadable file gives the defaults (watching off, no folder).
    pub fn load(path: &Path) -> Self {
        fs::read(path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> io::Result<()> {
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        let tmp = path.with_extension("json.tmp");
        fs::write(
            &tmp,
            serde_json::to_vec_pretty(self).map_err(io::Error::other)?,
        )?;
        fs::rename(&tmp, path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_and_defaults() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("cfg").join("excel-sync.json");
        assert_eq!(WatchSettings::load(&p), WatchSettings::default());
        let s = WatchSettings {
            folder: Some("C:/Excel".into()),
            enabled: true,
        };
        s.save(&p).unwrap();
        assert_eq!(WatchSettings::load(&p), s);
        fs::write(&p, b"{broken").unwrap();
        assert_eq!(WatchSettings::load(&p), WatchSettings::default());
    }
}
