//! Same stable Firefox channel and published checksums as src/main/bramble-release.ts.
use super::{fetch_bytes, sha256};
use serde_json::Value;

const RELEASES: &str = "https://api.github.com/repos/bramble-sh/bramble/releases?per_page=100";

pub(super) struct Release {
    pub version: String,
    archive: Asset,
    sums: Asset,
}

struct Asset {
    name: String,
    url: String,
    size: u64,
    digest: Option<String>,
}

impl Asset {
    async fn fetch(&self) -> Result<Vec<u8>, String> {
        let bytes = fetch_bytes(&self.url).await?;
        if bytes.len() as u64 != self.size {
            return Err(format!("Unexpected size for {}", self.name));
        }
        if let Some(digest) = &self.digest {
            if !digest.eq_ignore_ascii_case(&format!("sha256:{}", sha256(&bytes))) {
                return Err(format!("GitHub checksum mismatch for {}", self.name));
            }
        }
        Ok(bytes)
    }
}

pub(super) async fn latest() -> Result<Release, String> {
    let bytes = fetch_bytes(RELEASES).await?;
    let list: Value =
        serde_json::from_slice(&bytes).map_err(|_| "Invalid response from GitHub".to_owned())?;
    select(&list)
}

fn select(list: &Value) -> Result<Release, String> {
    let releases = list.as_array().ok_or_else(|| {
        list["message"]
            .as_str()
            .unwrap_or("Invalid GitHub release list")
            .to_owned()
    })?;
    let (_, version, release) = releases
        .iter()
        .filter_map(|release| {
            if release["draft"] == true || release["prerelease"] == true {
                return None;
            }
            let version = release["tag_name"].as_str()?.strip_suffix("-firefox")?;
            let mut parts = version.split('.');
            let mut numbers = [0u64; 3];
            for number in &mut numbers {
                let part = parts.next()?;
                *number = part.parse().ok()?;
                if number.to_string() != part {
                    return None;
                }
            }
            parts
                .next()
                .is_none()
                .then_some((numbers, version, release))
        })
        .max_by_key(|item| item.0)
        .ok_or("No stable Bramble Firefox release found")?;
    let assets = release["assets"]
        .as_array()
        .ok_or("Missing Bramble release assets")?;
    let asset = |name: String, limit: u64| -> Result<Asset, String> {
        let url = format!(
            "https://github.com/bramble-sh/bramble/releases/download/{version}-firefox/{name}"
        );
        let mut matches = assets.iter().filter(|item| item["name"] == name);
        let item = matches.next().ok_or_else(|| format!("Missing {name}"))?;
        let size = item["size"].as_u64().unwrap_or_default();
        if matches.next().is_some()
            || item["browser_download_url"] != url
            || !(1..=limit).contains(&size)
        {
            return Err(format!("Invalid Bramble release asset: {name}"));
        }
        Ok(Asset {
            name,
            url,
            size,
            digest: item["digest"].as_str().map(str::to_owned),
        })
    };
    Ok(Release {
        version: version.to_owned(),
        archive: asset(format!("bramble_firefox_{version}.zip"), 32 * 1024 * 1024)?,
        sums: asset("SHA256SUMS".to_owned(), 64 * 1024)?,
    })
}

impl Release {
    pub async fn download(&self) -> Result<Vec<u8>, String> {
        let sums = self.sums.fetch().await?;
        let bytes = self.archive.fetch().await?;
        self.verify(&sums, &bytes)?;
        Ok(bytes)
    }

    fn verify(&self, sums: &[u8], bytes: &[u8]) -> Result<(), String> {
        let text = std::str::from_utf8(sums).map_err(|_| "Invalid SHA256SUMS")?;
        let mut matches = text.lines().filter_map(|line| {
            let mut fields = line.split_whitespace();
            let hash = fields.next()?;
            let name = fields.next()?.trim_start_matches('*');
            (name == self.archive.name && fields.next().is_none()).then_some(hash)
        });
        let hash = matches.next().ok_or("Missing Bramble archive checksum")?;
        if matches.next().is_some() || !hash.eq_ignore_ascii_case(&sha256(bytes)) {
            return Err("Bramble archive checksum mismatch".to_owned());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn release() -> Value {
        let asset = |name: &str| {
            json!({
                "name": name, "size": 123,
                "browser_download_url": format!("https://github.com/bramble-sh/bramble/releases/download/1.10.0-firefox/{name}")
            })
        };
        json!([
            {"tag_name": "2.0.0-chrome"},
            {"tag_name": "2.0.0-firefox", "prerelease": true},
            {"tag_name": "1.10.0-firefox", "assets": [asset("bramble_firefox_1.10.0.zip"), asset("SHA256SUMS")]},
            {"tag_name": "1.9.0-firefox"}
        ])
    }

    #[test]
    fn bramble_selects_stable_firefox_and_verifies_archive() {
        let selected = select(&release()).unwrap();
        assert_eq!(selected.version, "1.10.0");
        let sums = format!("{}  bramble_firefox_1.10.0.zip", sha256(b"zip"));
        assert!(selected.verify(sums.as_bytes(), b"zip").is_ok());
        assert!(selected.verify(sums.as_bytes(), b"changed").is_err());
        assert!(selected.verify(b"", b"zip").is_err());
    }

    #[test]
    fn bramble_rejects_unexpected_asset_sources() {
        let mut list = release();
        list[2]["assets"][0]["browser_download_url"] = json!("https://example.org/file.zip");
        assert!(select(&list).is_err());
        assert!(select(&json!([])).is_err());
    }
}
