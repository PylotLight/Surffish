//! The migration bridge behind Settings → General → Import: the other
//! browsers' profiles on this machine and their data.
//!
//! - Chromium browsers (Chrome, Brave, Microsoft Edge, Arc): each
//!   `<profile>/Bookmarks` is JSON; `<profile>/History` is a SQLite
//!   database. `Local State` maps profile directories to display names.
//! - Firefox: `profiles.ini` names the profile directories; their
//!   `places.sqlite` holds the bookmarks and the history.
//! - Safari: `~/Library/Safari/Bookmarks.plist` (a binary plist, read with
//!   the `plist` crate) and `History.db`.
//!
//! SQLite has no crate in the offline cache, so the databases are answered
//! by `/usr/bin/sqlite3 -json` — macOS's own CLI — over a *copy* of the
//! file, like Electron copying the locked live database aside first (a
//! WAL-mode header is flipped so the copy reads without its sidecars).

use nsh_core::prelude::*;

/// Other browsers' bookmarks and history, for the frame's import.
#[module]
pub struct BrowserImport;

#[cfg(target_os = "macos")]
#[module]
impl BrowserImport {
    /// The browser profiles found on this machine, as a JSON array:
    /// `[{"id":…,"browser":…,"label":…,"profile":…,"hasBookmarks":…,
    /// "hasHistory":…}]`.
    pub async fn sources() -> String {
        macos::sources_json()
    }

    /// One source's bookmarks as a JSON tree of
    /// `{"title":…,"url":…}` leaves and `{"title":…,"children":[…]}`
    /// folders.
    pub async fn bookmarks(id: String) -> Result<String, String> {
        macos::bookmarks(&id).await
    }

    /// One source's history as a JSON array of
    /// `{"url":…,"title":…,"visitedAt":…}` entries, newest first.
    pub async fn history(id: String) -> Result<String, String> {
        macos::history(&id).await
    }

    /// The Electron Surffish profile's own `surffish.db` (bookmarks,
    /// history, reading list and spaces) as one JSON object.
    pub async fn electron_profile() -> Result<String, String> {
        macos::electron_profile().await
    }
}

#[cfg(not(target_os = "macos"))]
#[module]
impl BrowserImport {
    /// As above; no other browsers here.
    pub async fn sources() -> String {
        "[]".to_owned()
    }

    /// As above; unavailable off macOS.
    pub async fn bookmarks(_id: String) -> Result<String, String> {
        Err("Browser import needs macOS".to_owned())
    }

    /// As above; unavailable off macOS.
    pub async fn history(_id: String) -> Result<String, String> {
        Err("Browser import needs macOS".to_owned())
    }

    /// As above; unavailable off macOS.
    pub async fn electron_profile() -> Result<String, String> {
        Err("Browser import needs macOS".to_owned())
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::collections::HashMap;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};

    use serde::Serialize;
    use serde_json::Value;

    /// One browser profile the frame can import from.
    #[derive(Clone, Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Source {
        id: String,
        browser: String,
        label: String,
        profile: String,
        has_bookmarks: bool,
        has_history: bool,
    }

    /// A profile plus the directory its id names.
    struct Resolved {
        source: Source,
        directory: PathBuf,
    }

    /// An imported bookmark or folder (the frame's `ImportedNode`).
    #[derive(Clone, Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Node {
        title: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        url: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        children: Option<Vec<Node>>,
    }

    /// One imported history entry (the frame's `ImportedHistoryEntry`).
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct HistoryEntry {
        url: String,
        title: String,
        visited_at: i64,
    }

    fn home() -> PathBuf {
        std::env::var("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("."))
    }

    fn text(value: Option<&Value>) -> String {
        value.and_then(Value::as_str).unwrap_or("").to_string()
    }

    fn number(value: Option<&Value>) -> Option<i64> {
        match value? {
            // Safari's visit times are REALs; the others' are integers
            // (Chromium's arrive cast to text to keep their precision).
            Value::Number(value) => value
                .as_i64()
                .or_else(|| value.as_f64().map(|seconds| seconds.trunc() as i64)),
            Value::String(value) => value.parse().ok(),
            _ => None,
        }
    }

    // ---- timestamps (src/shared/bookmark-import.ts's converters) ----------

    /// Chromium timestamps count microseconds from 1601-01-01 UTC.
    const WINDOWS_EPOCH_OFFSET_MS: i64 = 11_644_473_600_000;
    /// Safari's visit times count seconds from 2001-01-01 UTC.
    const MAC_EPOCH_MS: i64 = 978_307_200_000;
    /// Anything older than 1995 is a clock accident, not a visit.
    const MIN_REASONABLE_MS: i64 = 788_937_600_000;

    fn now_ms() -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|since| since.as_millis() as i64)
            .unwrap_or(0)
    }

    fn reasonable(ms: i64) -> Option<i64> {
        if ms >= MIN_REASONABLE_MS && ms <= now_ms() + 366 * 86_400_000 {
            Some(ms)
        } else {
            None
        }
    }

    fn chromium_time_to_ms(value: Option<&Value>) -> Option<i64> {
        reasonable(number(value)? / 1000 - WINDOWS_EPOCH_OFFSET_MS)
    }

    /// Firefox PRTime: microseconds since the Unix epoch.
    fn pr_time_to_ms(value: Option<&Value>) -> Option<i64> {
        reasonable(number(value)? / 1000)
    }

    fn mac_time_to_ms(value: Option<&Value>) -> Option<i64> {
        reasonable(MAC_EPOCH_MS + number(value)? * 1000)
    }

    // ---- SQLite ----------------------------------------------------------

    static COPY_SEQ: AtomicU64 = AtomicU64::new(0);

    /// Copies a database aside (the browser may hold the live file locked)
    /// and carries its WAL sidecars too — Safari keeps uncheckpointed
    /// history there. Without a WAL file, a WAL-mode header is flipped so
    /// the copy reads as the legacy format.
    fn sqlite_copy(path: &Path) -> Result<PathBuf, String> {
        let dir = std::env::temp_dir().join(format!(
            "surffish-import-{}-{}",
            std::process::id(),
            COPY_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir)
            .map_err(|error| format!("the import's temp folder failed: {error}"))?;
        let copy = dir.join("database.sqlite");
        std::fs::copy(path, &copy)
            .map_err(|error| format!("the database copy failed: {error}"))?;
        let mut has_wal = false;
        for suffix in ["-wal", "-shm"] {
            let from = format!("{}{suffix}", path.display());
            if !Path::new(&from).is_file() {
                continue;
            }
            if suffix == "-wal" {
                has_wal = true;
            }
            let _ = std::fs::copy(&from, format!("{}{suffix}", copy.display()));
        }
        if !has_wal {
            rewrite_legacy_journal_header(&copy)?;
        }
        Ok(dir)
    }

    fn rewrite_legacy_journal_header(path: &Path) -> Result<(), String> {
        use std::io::{Read, Seek, SeekFrom, Write};
        let mut file = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(path)
            .map_err(|error| format!("the database copy failed: {error}"))?;
        let mut header = [0u8; 20];
        if file.read(&mut header).map_err(|error| error.to_string())? < 20 {
            return Ok(());
        }
        if &header[..15] != b"SQLite format 3" || header[18] != 2 || header[19] != 2 {
            return Ok(());
        }
        file.seek(SeekFrom::Start(18))
            .map_err(|error| error.to_string())?;
        file.write_all(&header[18..20])
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    /// Runs one query through `/usr/bin/sqlite3 -json` over a copy and
    /// parses its rows.
    fn sqlite_json(path: &Path, sql: &str) -> Result<Vec<Value>, String> {
        let dir = sqlite_copy(path)?;
        let result = (|| {
            let output = std::process::Command::new("/usr/bin/sqlite3")
                .arg("-json")
                .arg(dir.join("database.sqlite"))
                .arg(sql)
                .output()
                .map_err(|error| format!("sqlite3 could not start: {error}"))?;
            if !output.status.success() {
                let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
                return Err(if detail.is_empty() {
                    "sqlite3 failed".to_owned()
                } else {
                    format!("sqlite3 failed: {detail}")
                });
            }
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if stdout.is_empty() {
                return Ok(Vec::new());
            }
            serde_json::from_str(&stdout)
                .map_err(|error| format!("sqlite3 returned unreadable JSON: {error}"))
        })();
        let _ = std::fs::remove_dir_all(&dir);
        result
    }

    const CHROMIUM_HISTORY_SQL: &str = "SELECT url, title, CAST(last_visit_time AS TEXT) AS visited FROM urls WHERE hidden = 0 AND last_visit_time > 0 AND (url LIKE 'http://%' OR url LIKE 'https://%') ORDER BY last_visit_time DESC LIMIT 5000";
    const FIREFOX_BOOKMARKS_SQL: &str = "SELECT b.id AS id, b.type AS type, b.parent AS parent, b.position AS position, b.title AS title, b.guid AS guid, p.url AS url FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id = b.fk";
    const FIREFOX_HISTORY_SQL: &str = "SELECT url, title, last_visit_date AS visited FROM moz_places WHERE last_visit_date IS NOT NULL AND hidden = 0 AND (url LIKE 'http://%' OR url LIKE 'https://%') ORDER BY last_visit_date DESC LIMIT 5000";
    const SAFARI_HISTORY_SQL: &str = "SELECT i.url AS url, (SELECT v2.title FROM history_visits v2 WHERE v2.history_item = i.id ORDER BY v2.visit_time DESC LIMIT 1) AS title, MAX(v.visit_time) AS visited FROM history_items i JOIN history_visits v ON v.history_item = i.id WHERE i.url LIKE 'http://%' OR i.url LIKE 'https://%' GROUP BY i.id ORDER BY visited DESC LIMIT 5000";

    fn history_entries(
        rows: &[Value],
        to_ms: fn(Option<&Value>) -> Option<i64>,
    ) -> Vec<HistoryEntry> {
        rows.iter()
            .filter_map(|row| {
                let url = text(Some(row.get("url")?));
                let lower = url.to_lowercase();
                if !(lower.starts_with("http://") || lower.starts_with("https://")) {
                    return None;
                }
                let visited_at = to_ms(row.get("visited"))?;
                Some(HistoryEntry {
                    url,
                    title: text(row.get("title")),
                    visited_at,
                })
            })
            .collect()
    }

    // ---- Chrome (and any Chromium profile) --------------------------------

    const CHROMIUM_ROOT_LABELS: [(&str, &str); 3] = [
        ("bookmark_bar", "Bookmarks bar"),
        ("other", "Other bookmarks"),
        ("synced", "Mobile bookmarks"),
    ];

    fn chromium_node(value: &Value, depth: usize) -> Option<Node> {
        let object = value.as_object()?;
        if depth > 100 {
            return None;
        }
        let kind = text(object.get("type"));
        if kind == "url" {
            return Some(Node {
                title: text(object.get("name")),
                url: Some(text(object.get("url"))),
                children: None,
            });
        }
        if kind == "folder" || object.get("children").is_some_and(Value::is_array) {
            let children = object
                .get("children")
                .and_then(Value::as_array)
                .map(|children| {
                    children
                        .iter()
                        .filter_map(|child| chromium_node(child, depth + 1))
                        .collect()
                })
                .unwrap_or_default();
            return Some(Node {
                title: text(object.get("name")),
                url: None,
                children: Some(children),
            });
        }
        None
    }

    fn chromium_tree(value: &Value) -> Result<Vec<Node>, String> {
        let roots = value
            .get("roots")
            .and_then(Value::as_object)
            .ok_or("This is not a Chromium Bookmarks file.")?;
        let mut keys: Vec<String> = CHROMIUM_ROOT_LABELS
            .iter()
            .map(|(key, _)| (*key).to_string())
            .collect();
        let extra: Vec<String> = roots
            .keys()
            .filter(|key| !keys.contains(*key))
            .cloned()
            .collect();
        keys.extend(extra);
        let mut result = Vec::new();
        for key in keys {
            // A root the profile does not have is simply skipped.
            let Some(root) = roots.get(&key) else {
                continue;
            };
            let Some(node) = chromium_node(root, 0) else {
                continue;
            };
            let Some(children) = node.children.as_ref() else {
                continue;
            };
            if children.is_empty() {
                continue;
            }
            let title = if node.title.is_empty() {
                CHROMIUM_ROOT_LABELS
                    .iter()
                    .find(|(name, _)| *name == key)
                    .map(|(_, label)| (*label).to_string())
                    .unwrap_or(key)
            } else {
                node.title.clone()
            };
            result.push(Node {
                title,
                url: None,
                children: Some(children.clone()),
            });
        }
        Ok(result)
    }

    /// `Local State` maps profile directories ("Default", "Profile 2") to
    /// the names people chose.
    fn profile_names(local_state: &Path) -> HashMap<String, String> {
        let mut names = HashMap::new();
        let Ok(raw) = std::fs::read_to_string(local_state) else {
            return names;
        };
        let Ok(value) = serde_json::from_str::<Value>(&raw) else {
            return names;
        };
        let Some(cache) = value
            .pointer("/profile/info_cache")
            .and_then(Value::as_object)
        else {
            return names;
        };
        for (directory, info) in cache {
            let name = info
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            if !name.is_empty() {
                names.insert(directory.clone(), name);
            }
        }
        names
    }

    fn is_profile_directory(name: &str) -> bool {
        let Some(rest) = name.strip_prefix("Profile ") else {
            return false;
        };
        !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit())
    }

    /// Default first, then numbered profiles numerically, then the rest.
    fn profile_order(a: &str, b: &str) -> std::cmp::Ordering {
        let rank = |name: &str| -> (u8, String) {
            if name == "Default" {
                return (0, String::new());
            }
            match name
                .strip_prefix("Profile ")
                .and_then(|rest| rest.parse::<i64>().ok())
            {
                Some(number) => (1, format!("{number:020}")),
                None => (2, name.to_string()),
            }
        };
        rank(a).cmp(&rank(b))
    }

    fn scan_chromium(
        support: &Path,
        subpath: &str,
        browser: &str,
        label: &str,
    ) -> Vec<Resolved> {
        let user_data = support.join(subpath);
        let Ok(entries) = std::fs::read_dir(&user_data) else {
            return Vec::new();
        };
        let names = profile_names(&user_data.join("Local State"));
        let mut directories: Vec<String> = entries
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.path().is_dir())
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name == "Default" || is_profile_directory(name) || names.contains_key(name))
            .collect();
        directories.sort_by(|a, b| profile_order(a, b));
        directories
            .into_iter()
            .filter_map(|directory| {
                let path = user_data.join(&directory);
                let has_bookmarks = path.join("Bookmarks").is_file();
                let has_history = path.join("History").is_file();
                if !has_bookmarks && !has_history {
                    return None;
                }
                Some(Resolved {
                    directory: path.clone(),
                    source: Source {
                        id: format!("{browser}:{}", path.display()),
                        browser: browser.to_owned(),
                        label: label.to_owned(),
                        profile: names
                            .get(&directory)
                            .cloned()
                            .unwrap_or_else(|| directory.clone()),
                        has_bookmarks,
                        has_history,
                    },
                })
            })
            .collect()
    }

    // ---- Firefox ----------------------------------------------------------

    /// profiles.ini: `[ProfileN]` sections with Name/Path/IsRelative; the
    /// `[Install…]` Default= wins as the default profile.
    fn parse_profiles_ini(source: &str) -> Vec<(String, String, bool, bool)> {
        let mut sections: Vec<(String, Vec<(String, String)>)> = Vec::new();
        for raw_line in source.lines() {
            let line = raw_line.trim();
            if line.is_empty() || line.starts_with(';') || line.starts_with('#') {
                continue;
            }
            if let Some(inner) = line
                .strip_prefix('[')
                .and_then(|rest| rest.strip_suffix(']'))
            {
                sections.push((inner.to_string(), Vec::new()));
                continue;
            }
            if let Some((key, value)) = line.split_once('=') {
                let key = key.trim();
                if !key.is_empty() {
                    if let Some(last) = sections.last_mut() {
                        last.1.push((key.to_string(), value.trim().to_string()));
                    }
                }
            }
        }
        let install_defaults: Vec<String> = sections
            .iter()
            .filter(|(name, _)| name.starts_with("Install"))
            .filter_map(|(_, values)| {
                values
                    .iter()
                    .find(|(key, _)| key == "Default")
                    .map(|(_, value)| value.clone())
            })
            .filter(|value| !value.is_empty())
            .collect();
        sections
            .into_iter()
            .filter(|(name, values)| {
                name.strip_prefix("Profile").is_some_and(|rest| {
                    !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit())
                }) && values.iter().any(|(key, _)| key == "Path")
            })
            .map(|(_, values)| {
                let value_of = |key: &str| {
                    values
                        .iter()
                        .find(|(section_key, _)| section_key == key)
                        .map(|(_, value)| value.as_str())
                        .unwrap_or("")
                };
                let path = value_of("Path").to_string();
                let profile = if value_of("Name").is_empty() {
                    path.clone()
                } else {
                    value_of("Name").to_string()
                };
                let is_default = if install_defaults.is_empty() {
                    value_of("Default") == "1"
                } else {
                    install_defaults.iter().any(|value| *value == path)
                };
                (profile, path, value_of("IsRelative") != "0", is_default)
            })
            .collect()
    }

    fn scan_firefox(support: &Path) -> Vec<Resolved> {
        let root = support.join("Firefox");
        let mut profiles: Vec<(String, String, bool)> = Vec::new();
        if let Ok(raw) = std::fs::read_to_string(root.join("profiles.ini")) {
            for (profile, path, is_relative, is_default) in parse_profiles_ini(&raw) {
                let resolved = if is_relative || !Path::new(&path).is_absolute() {
                    path.split(['/', '\\'])
                        .fold(root.clone(), |joined, part| joined.join(part))
                } else {
                    PathBuf::from(&path)
                };
                profiles.push((profile, resolved.to_string_lossy().into_owned(), is_default));
            }
        }
        if profiles.is_empty() {
            // No profiles.ini: fall back to any profile folder that has a
            // places database.
            let folder = root.join("Profiles");
            let parent = if folder.is_dir() { folder } else { root.clone() };
            if let Ok(entries) = std::fs::read_dir(&parent) {
                let mut fallback: Vec<(String, String, bool)> = entries
                    .filter_map(|entry| entry.ok())
                    .filter(|entry| entry.path().is_dir())
                    .map(|entry| {
                        let name = entry.file_name().to_string_lossy().into_owned();
                        (
                            name.clone(),
                            entry.path().to_string_lossy().into_owned(),
                            false,
                        )
                    })
                    .collect();
                fallback.sort_by(|a, b| a.0.cmp(&b.0));
                profiles = fallback;
            }
        }
        profiles.sort_by(|a, b| b.2.cmp(&a.2));
        profiles
            .into_iter()
            .filter_map(|(profile, path, _)| {
                if !Path::new(&path).join("places.sqlite").is_file() {
                    return None;
                }
                Some(Resolved {
                    directory: PathBuf::from(&path),
                    source: Source {
                        id: format!("firefox:{path}"),
                        browser: "firefox".to_owned(),
                        label: "Firefox".to_owned(),
                        profile,
                        has_bookmarks: true,
                        has_history: true,
                    },
                })
            })
            .collect()
    }

    // ---- Safari -----------------------------------------------------------

    const SAFARI_FOLDER_LABELS: [(&str, &str); 3] = [
        ("BookmarksBar", "Favorites"),
        ("BookmarksMenu", "Bookmarks Menu"),
        ("com.apple.ReadingList", "Reading List"),
    ];

    /// ~/Library/Safari is privacy-protected: without Full Disk Access we
    /// can't even list it, so always offer Safari and explain the permission
    /// when reading fails.
    fn safari_flag(directory: &Path, name: &str) -> bool {
        match std::fs::metadata(directory.join(name)) {
            Ok(_) => true,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
            Err(_) => true,
        }
    }

    fn scan_safari(home: &Path) -> Vec<Resolved> {
        let directory = home.join("Library/Safari");
        vec![Resolved {
            directory: directory.clone(),
            source: Source {
                id: format!("safari:{}", directory.display()),
                browser: "safari".to_owned(),
                label: "Safari".to_owned(),
                profile: "Safari".to_owned(),
                has_bookmarks: safari_flag(&directory, "Bookmarks.plist"),
                has_history: safari_flag(&directory, "History.db"),
            },
        }]
    }

    fn safari_node(value: &Value, depth: usize) -> Option<Node> {
        let object = value.as_object()?;
        if depth > 100 {
            return None;
        }
        let kind = text(object.get("WebBookmarkType"));
        if kind == "WebBookmarkTypeLeaf" {
            let title = object
                .get("URIDictionary")
                .and_then(Value::as_object)
                .and_then(|uri| uri.get("title"))
                .and_then(Value::as_str)
                .map(str::to_string)
                .filter(|title| !title.is_empty())
                .or_else(|| object.get("Title").and_then(Value::as_str).map(str::to_string))
                .unwrap_or_default();
            return Some(Node {
                title,
                url: Some(text(object.get("URLString"))),
                children: None,
            });
        }
        if kind == "WebBookmarkTypeList" {
            let children = object
                .get("Children")
                .and_then(Value::as_array)
                .map(|children| {
                    children
                        .iter()
                        .filter_map(|child| safari_node(child, depth + 1))
                        .collect()
                })
                .unwrap_or_default();
            let title = text(object.get("Title"));
            let mapped = SAFARI_FOLDER_LABELS
                .iter()
                .find(|(name, _)| *name == title)
                .map(|(_, label)| (*label).to_string())
                .unwrap_or(title);
            return Some(Node {
                title: mapped,
                url: None,
                children: Some(children),
            });
        }
        // WebBookmarkTypeProxy (the History entry) and anything unknown
        // are skipped.
        None
    }

    fn safari_tree(path: &Path) -> Result<Vec<Node>, String> {
        let value = plist::Value::from_file(path)
            .map_err(|error| format!("could not read the Safari bookmarks plist: {error}"))?;
        let json = serde_json::to_value(&value)
            .map_err(|error| format!("could not read the Safari bookmarks plist: {error}"))?;
        safari_tree_value(&json)
    }

    fn safari_tree_value(json: &Value) -> Result<Vec<Node>, String> {
        let object = json
            .as_object()
            .ok_or("This is not a Safari Bookmarks.plist file.")?;
        if text(object.get("WebBookmarkType")) != "WebBookmarkTypeList" {
            return Err("This is not a Safari Bookmarks.plist file.".to_owned());
        }
        Ok(object
            .get("Children")
            .and_then(Value::as_array)
            .map(|children| {
                children
                    .iter()
                    .filter_map(|child| safari_node(child, 1))
                    .filter(|node| {
                        node.children
                            .as_ref()
                            .is_none_or(|children| !children.is_empty())
                    })
                    .collect()
            })
            .unwrap_or_default())
    }

    // ---- Firefox's places database ------------------------------------------

    struct FirefoxRow {
        id: i64,
        kind: i64,
        parent: i64,
        position: i64,
        title: String,
        guid: String,
        url: String,
    }

    const FIREFOX_ROOT_LABELS: [(&str, &str); 4] = [
        ("toolbar_____", "Bookmarks Toolbar"),
        ("menu________", "Bookmarks Menu"),
        ("unfiled_____", "Other Bookmarks"),
        ("mobile______", "Mobile Bookmarks"),
    ];

    fn firefox_rows(rows: &[Value]) -> Vec<FirefoxRow> {
        rows.iter()
            .map(|row| FirefoxRow {
                id: number(row.get("id")).unwrap_or(0),
                kind: number(row.get("type")).unwrap_or(0),
                parent: number(row.get("parent")).unwrap_or(0),
                position: number(row.get("position")).unwrap_or(0),
                title: text(row.get("title")),
                guid: text(row.get("guid")),
                url: text(row.get("url")),
            })
            .collect()
    }

    fn firefox_build(
        row: &FirefoxRow,
        by_parent: &HashMap<i64, Vec<&FirefoxRow>>,
        depth: usize,
    ) -> Option<Node> {
        if row.kind == 1 {
            return Some(Node {
                title: row.title.clone(),
                url: Some(row.url.clone()),
                children: None,
            });
        }
        if row.kind != 2 || depth > 100 {
            return None;
        }
        let children = by_parent
            .get(&row.id)
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|child| firefox_build(child, by_parent, depth + 1))
            .collect::<Vec<Node>>();
        Some(Node {
            title: row.title.clone(),
            url: None,
            children: Some(children),
        })
    }

    fn firefox_tree(rows: &[Value]) -> Vec<Node> {
        let rows = firefox_rows(rows);
        let mut by_parent: HashMap<i64, Vec<&FirefoxRow>> = HashMap::new();
        for row in &rows {
            by_parent.entry(row.parent).or_default().push(row);
        }
        for children in by_parent.values_mut() {
            children.sort_by_key(|row| row.position);
        }
        let mut roots: Vec<&FirefoxRow> = rows
            .iter()
            .filter(|row| {
                !row.guid.is_empty()
                    && FIREFOX_ROOT_LABELS
                        .iter()
                        .any(|(guid, _)| *guid == row.guid)
            })
            .collect();
        roots.sort_by_key(|row| {
            FIREFOX_ROOT_LABELS
                .iter()
                .position(|(guid, _)| *guid == row.guid)
                .unwrap_or(99)
        });
        let mut result = Vec::new();
        for root in roots {
            let Some(node) = firefox_build(root, &by_parent, 0) else {
                continue;
            };
            let Some(children) = node.children.as_ref() else {
                continue;
            };
            if children.is_empty() {
                continue;
            }
            let label = FIREFOX_ROOT_LABELS
                .iter()
                .find(|(guid, _)| *guid == root.guid)
                .map(|(_, label)| (*label).to_string())
                .unwrap_or_else(|| root.title.clone());
            result.push(Node {
                title: label,
                url: None,
                children: Some(children.clone()),
            });
        }
        result
    }

    // ---- the module's answers -----------------------------------------------

    pub fn sources_json() -> String {
        let home = home();
        let support = home.join("Library/Application Support");
        let mut sources = scan_chromium(
            &support,
            "Google/Chrome",
            "chrome",
            "Chrome",
        );
        sources.extend(scan_chromium(
            &support,
            "BraveSoftware/Brave-Browser",
            "brave",
            "Brave",
        ));
        sources.extend(scan_chromium(
            &support,
            "Microsoft Edge",
            "edge",
            "Microsoft Edge",
        ));
        sources.extend(scan_chromium(&support, "Arc/User Data", "arc", "Arc"));
        sources.extend(scan_firefox(&support));
        sources.extend(scan_safari(&home));
        serde_json::to_string(
            &sources
                .iter()
                .map(|resolved| &resolved.source)
                .collect::<Vec<_>>(),
        )
        .unwrap_or_else(|_| "[]".to_owned())
    }

    fn find(id: &str) -> Option<Resolved> {
        let home = home();
        let support = home.join("Library/Application Support");
        let mut sources = scan_chromium(
            &support,
            "Google/Chrome",
            "chrome",
            "Chrome",
        );
        sources.extend(scan_chromium(
            &support,
            "BraveSoftware/Brave-Browser",
            "brave",
            "Brave",
        ));
        sources.extend(scan_chromium(
            &support,
            "Microsoft Edge",
            "edge",
            "Microsoft Edge",
        ));
        sources.extend(scan_chromium(&support, "Arc/User Data", "arc", "Arc"));
        sources.extend(scan_firefox(&support));
        sources.extend(scan_safari(&home));
        sources
            .into_iter()
            .find(|resolved| resolved.source.id == id)
    }

    fn describe_read_error(source: &Source, what: &str, error: &std::io::Error) -> String {
        match error.kind() {
            std::io::ErrorKind::NotFound => {
                format!("{} has no {what} in this profile.", source.label)
            }
            _ if matches!(error.raw_os_error(), Some(1) | Some(13)) => {
                if source.browser == "safari" {
                    format!(
                        "macOS blocked access to Safari's {what}. Give Surffish Full Disk Access (System Settings → Privacy & Security → Full Disk Access), then try again."
                    )
                } else {
                    format!("Surffish isn't allowed to read {}'s {what}.", source.label)
                }
            }
            _ => format!("Could not read {} {what}: {error}", source.label),
        }
    }

    pub async fn bookmarks(id: &str) -> Result<String, String> {
        let resolved = find(id)
            .ok_or("That browser profile is no longer available. Refresh the list and try again.")?;
        let source = &resolved.source;
        let nodes = match source.browser.as_str() {
            "chrome" | "brave" | "edge" | "arc" => {
                let path = resolved.directory.join("Bookmarks");
                let raw = std::fs::read_to_string(&path).map_err(|error| {
                    describe_read_error(source, "bookmarks", &error)
                })?;
                let value: Value = serde_json::from_str(&raw)
                    .map_err(|_| "This is not a Chromium Bookmarks file.".to_owned())?;
                chromium_tree(&value)?
            }
            "firefox" => {
                let path = resolved.directory.join("places.sqlite");
                let rows = sqlite_json(&path, FIREFOX_BOOKMARKS_SQL)
                    .map_err(|error| format!("{}: {error}", source.label))?;
                firefox_tree(&rows)
            }
            _ => safari_tree(&resolved.directory.join("Bookmarks.plist"))
                .map_err(|error| {
                    let path = resolved.directory.join("Bookmarks.plist");
                    match std::fs::metadata(&path) {
                        Ok(_) => error,
                        Err(io_error) => describe_read_error(source, "bookmarks", &io_error),
                    }
                })?,
        };
        serde_json::to_string(&nodes).map_err(|error| error.to_string())
    }

    pub async fn history(id: &str) -> Result<String, String> {
        let resolved = find(id)
            .ok_or("That browser profile is no longer available. Refresh the list and try again.")?;
        let source = &resolved.source;
        let entries = match source.browser.as_str() {
            "chrome" | "brave" | "edge" | "arc" => history_entries(
                &sqlite_json(&resolved.directory.join("History"), CHROMIUM_HISTORY_SQL)
                    .map_err(|error| format!("{}: {error}", source.label))?,
                chromium_time_to_ms,
            ),
            "firefox" => history_entries(
                &sqlite_json(&resolved.directory.join("places.sqlite"), FIREFOX_HISTORY_SQL)
                    .map_err(|error| format!("{}: {error}", source.label))?,
                pr_time_to_ms,
            ),
            _ => history_entries(
                &sqlite_json(&resolved.directory.join("History.db"), SAFARI_HISTORY_SQL)
                    .map_err(|error| format!("{}: {error}", source.label))?,
                mac_time_to_ms,
            ),
        };
        serde_json::to_string(&entries).map_err(|error| error.to_string())
    }

    // ---- the Electron Surffish profile (surffish.db) ------------------------

    const ELECTRON_BOOKMARKS_SQL: &str = "SELECT id, parent_id, kind, title, url, position FROM bookmarks WHERE deleted_at IS NULL ORDER BY position ASC";
    const ELECTRON_HISTORY_SQL: &str = "SELECT url, title, visited_at AS visited FROM history_visits WHERE (url LIKE 'http://%' OR url LIKE 'https://%') ORDER BY visited_at DESC LIMIT 5000";
    const ELECTRON_READING_SQL: &str = "SELECT url, title, added_at, read_at FROM reading_list WHERE deleted_at IS NULL ORDER BY added_at DESC";
    const ELECTRON_SPACES_SQL: &str = "SELECT id, name FROM spaces WHERE deleted_at IS NULL ORDER BY position ASC";

    /// Flattens Electron's parent/position bookmark tree into the frame's
    /// flat bookmarks: a url row's folder is its ancestor folder titles
    /// joined by " / " (the frame's folder separator). Root folders
    /// (no parent, or a parent that is not a folder row) stay bare.
    fn electron_bookmarks(rows: &[Value]) -> (Vec<Value>, Vec<String>) {
        let mut by_id: HashMap<String, &Value> = HashMap::new();
        for row in rows {
            let id = text(row.get("id"));
            if !id.is_empty() {
                by_id.insert(id, row);
            }
        }
        let folder_path = |row: &Value| -> Vec<String> {
            let mut parts = Vec::new();
            let mut current = row.get("parent_id").and_then(Value::as_str);
            let mut guard = 0;
            while let Some(parent_id) = current {
                guard += 1;
                if guard > 100 {
                    break;
                }
                let Some(parent) = by_id.get(parent_id) else {
                    break;
                };
                if text(parent.get("kind")) != "folder" {
                    break;
                }
                let title = text(parent.get("title"));
                if !title.is_empty() {
                    parts.push(title);
                }
                current = parent.get("parent_id").and_then(Value::as_str);
            }
            parts.reverse();
            parts
        };
        let mut bookmarks = Vec::new();
        let mut folders: Vec<String> = Vec::new();
        for row in rows {
            if text(row.get("kind")) != "url" {
                continue;
            }
            let url = text(row.get("url"));
            if !(url.starts_with("http://") || url.starts_with("https://")) {
                continue;
            }
            let path = folder_path(row);
            let folder = path.join(" / ");
            if !folder.is_empty() && !folders.contains(&folder) {
                folders.push(folder.clone());
            }
            let mut entry = serde_json::json!({
                "url": url,
                "title": text(row.get("title")),
                "pinned": false,
            });
            if !folder.is_empty() {
                entry["folder"] = Value::String(folder);
            }
            bookmarks.push(entry);
        }
        (bookmarks, folders)
    }

    pub async fn electron_profile() -> Result<String, String> {
        let support = home().join("Library/Application Support");
        let mut candidates = vec![support.join("Surffish").join("surffish.db")];
        candidates.push(
            support
                .join("Surffish Dev")
                .join("surffish.db"),
        );
        let path = candidates
            .into_iter()
            .find(|candidate| candidate.is_file())
            .ok_or("No Electron Surffish profile (surffish.db) was found.")?;
        let bookmark_rows =
            sqlite_json(&path, ELECTRON_BOOKMARKS_SQL).map_err(|error| error.to_string())?;
        let history_rows =
            sqlite_json(&path, ELECTRON_HISTORY_SQL).map_err(|error| error.to_string())?;
        let reading_rows =
            sqlite_json(&path, ELECTRON_READING_SQL).map_err(|error| error.to_string())?;
        let space_rows =
            sqlite_json(&path, ELECTRON_SPACES_SQL).map_err(|error| error.to_string())?;
        let (bookmarks, folders) = electron_bookmarks(&bookmark_rows);
        let history: Vec<Value> = history_rows
            .iter()
            .filter_map(|row| {
                let url = text(row.get("url"));
                if !(url.starts_with("http://") || url.starts_with("https://")) {
                    return None;
                }
                number(row.get("visited")).and_then(reasonable).map(|at| {
                    serde_json::json!({ "url": url, "title": text(row.get("title")), "at": at })
                })
            })
            .collect();
        let reading: Vec<Value> = reading_rows
            .iter()
            .filter_map(|row| {
                let url = text(row.get("url"));
                if !(url.starts_with("http://") || url.starts_with("https://")) {
                    return None;
                }
                Some(serde_json::json!({
                    "url": url,
                    "title": text(row.get("title")),
                    "read": number(row.get("read_at")).is_some(),
                    "at": number(row.get("added_at")).unwrap_or(0),
                }))
            })
            .collect();
        let spaces: Vec<Value> = space_rows
            .iter()
            .filter_map(|row| {
                let id: i64 = text(row.get("id")).parse().ok()?;
                Some(serde_json::json!({ "id": id, "name": text(row.get("name")) }))
            })
            .collect();
        Ok(serde_json::json!({
            "bookmarks": bookmarks,
            "bookmarkFolders": folders,
            "history": history,
            "reading": reading,
            "spaces": spaces,
        })
        .to_string())
    }

    #[cfg(test)]
    mod tests {
            use super::*;
            use serde_json::json;

        #[test]
        fn chromium_trees_keep_their_roots_and_folders() {
            let value = json!({
                "roots": {
                    "bookmark_bar": {
                        "type": "folder",
                        "name": "Bookmarks bar",
                        "children": [
                            { "type": "url", "name": "Rust", "url": "https://www.rust-lang.org/" },
                            {
                                "type": "folder",
                                "name": "Dev",
                                "children": [
                                    { "type": "url", "name": "Docs", "url": "https://doc.rust-lang.org/" },
                                ],
                            },
                        ],
                    },
                    "other": { "type": "folder", "name": "Other bookmarks", "children": [] },
                },
            });
            let tree = chromium_tree(&value).unwrap();
            // The empty root is dropped; the bar keeps its name and its shape.
            assert_eq!(tree.len(), 1);
            assert_eq!(tree[0].title, "Bookmarks bar");
            let bar = tree[0].children.as_ref().unwrap();
            assert_eq!(bar.len(), 2);
            assert_eq!(bar[1].title, "Dev");
            assert_eq!(
                bar[1].children.as_ref().unwrap()[0].url.as_deref(),
                Some("https://doc.rust-lang.org/")
            );
        }

        #[test]
        fn safari_trees_map_their_root_labels() {
            let value = json!({
                "WebBookmarkType": "WebBookmarkTypeList",
                "Children": [
                    {
                        "WebBookmarkType": "WebBookmarkTypeList",
                        "Title": "BookmarksBar",
                        "Children": [
                            {
                                "WebBookmarkType": "WebBookmarkTypeLeaf",
                                "URLString": "https://example.com/",
                                "URIDictionary": { "title": "Example" },
                            },
                        ],
                    },
                ],
            });
            let tree = safari_tree_value(&value).unwrap();
            assert_eq!(tree.len(), 1);
            assert_eq!(tree[0].title, "Favorites");
            let leaf = &tree[0].children.as_ref().unwrap()[0];
            assert_eq!(leaf.title, "Example");
            assert_eq!(leaf.url.as_deref(), Some("https://example.com/"));
        }

        #[test]
        fn firefox_trees_build_from_places_rows() {
            let rows = vec![
                json!({ "id": 1, "type": 2, "parent": 0, "position": 0, "title": null, "guid": "menu________", "url": null }),
                json!({ "id": 2, "type": 2, "parent": 1, "position": 0, "title": "Dev", "guid": null, "url": null }),
                json!({ "id": 3, "type": 1, "parent": 2, "position": 0, "title": "Rust", "guid": null, "url": "https://www.rust-lang.org/" }),
            ];
            let tree = firefox_tree(&rows);
            assert_eq!(tree.len(), 1);
            assert_eq!(tree[0].title, "Bookmarks Menu");
            let folder = &tree[0].children.as_ref().unwrap()[0];
            assert_eq!(folder.title, "Dev");
            assert_eq!(
                folder.children.as_ref().unwrap()[0].url.as_deref(),
                Some("https://www.rust-lang.org/")
            );
        }

        #[test]
        fn history_converts_each_browsers_clock() {
            let chromium = history_entries(
                &[json!({ "url": "https://example.com/", "title": "E", "visited": "13370000000000000" })],
                chromium_time_to_ms,
            );
            assert_eq!(
                chromium[0].visited_at,
                13_370_000_000_000 - WINDOWS_EPOCH_OFFSET_MS
            );
            let firefox = history_entries(
                &[json!({ "url": "https://example.com/", "title": "", "visited": 1_700_000_000_000_000i64 })],
                pr_time_to_ms,
            );
            assert_eq!(firefox[0].visited_at, 1_700_000_000_000);
            // Safari's visit times arrive as REALs; the fraction is dropped.
            let safari = history_entries(
                &[json!({ "url": "https://example.com/", "title": null, "visited": 819379263.5 })],
                mac_time_to_ms,
            );
            assert_eq!(safari[0].visited_at, MAC_EPOCH_MS + 819_379_263_000);
            // A non-http address and an impossible clock are not visits.
            assert!(history_entries(
                &[json!({ "url": "file:///tmp/x", "title": "", "visited": 1_700_000_000_000_000i64 })],
                pr_time_to_ms,
            )
            .is_empty());
            assert!(history_entries(
                &[json!({ "url": "https://example.com/", "title": "", "visited": 1 })],
                pr_time_to_ms,
            )
            .is_empty());
        }

        #[test]
        fn electron_bookmarks_flatten_folder_paths() {
            let rows = vec![
                json!({ "id": "root", "parent_id": null, "kind": "folder", "title": "Bookmarks", "url": null, "position": "a" }),
                json!({ "id": "dev", "parent_id": "root", "kind": "folder", "title": "Dev", "url": null, "position": "b" }),
                json!({ "id": "u1", "parent_id": "dev", "kind": "url", "title": "Rust", "url": "https://www.rust-lang.org/", "position": "c" }),
                json!({ "id": "u2", "parent_id": "root", "kind": "url", "title": "Top", "url": "https://example.com/", "position": "d" }),
            ];
            let (bookmarks, folders) = electron_bookmarks(&rows);
            assert_eq!(
                folders,
                vec!["Bookmarks / Dev".to_string(), "Bookmarks".to_string()]
            );
            assert_eq!(bookmarks.len(), 2);
            assert_eq!(bookmarks[0]["folder"], json!("Bookmarks / Dev"));
            assert_eq!(bookmarks[1]["folder"], json!("Bookmarks"));
        }

        #[test]
        fn profiles_ini_names_and_defaults() {
            let profiles = parse_profiles_ini(
                "[Profile2]\nName=Work\nPath=Work.profile\nIsRelative=1\nDefault=0\n\n\
                 [Profile3]\nName=Play\nPath=/Users/x/Library/Application Support/Firefox/Profiles/play\nIsRelative=0\n\n\
                 [Installabcdef]\nDefault=Work.profile\n",
            );
            assert_eq!(profiles.len(), 2);
            // The [Install…] default wins.
            assert_eq!(profiles[0], ("Work".to_string(), "Work.profile".to_string(), true, true));
            assert_eq!(profiles[1].0, "Play");
            assert!(!profiles[1].2);
        }
    }
}
