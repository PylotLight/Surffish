//! Mozilla Add-ons v5. A listing slug can change, so keep its GUID for updates.
use super::{fetch_bytes, sha256, url_encode_query};
use serde_json::Value;

const API: &str = "https://addons.mozilla.org/api/v5/addons";
const FILES: &str = "https://addons.mozilla.org/firefox/downloads/file/";
const MAX_BYTES: u64 = 64 * 1024 * 1024;

async fn request(path: &str) -> Result<Value, String> {
    let data = fetch_bytes(&format!("{API}/{path}")).await?;
    let response: Value =
        serde_json::from_slice(&data).map_err(|_| "Mozilla returned an invalid response")?;
    if let Some(message) = response["detail"].as_str() {
        return Err(format!("Firefox Add-ons: {message}"));
    }
    Ok(response)
}

pub(super) struct Package {
    pub identifier: String,
    pub version: String,
    url: String,
    size: u64,
    hash: String,
}

pub(super) async fn lookup(key: &str) -> Result<Package, String> {
    let lookup = key
        .strip_prefix("amo:")
        .or_else(|| key.strip_prefix("amo-slug:"))
        .filter(|value| !value.is_empty() && !matches!(*value, "." | ".."))
        .ok_or("Invalid Firefox Add-ons link")?;
    let data = request(&format!("addon/{}/?lang=en-US", url_encode_query(lookup))).await?;
    package(key, &data)
}

fn package(key: &str, data: &Value) -> Result<Package, String> {
    if data["type"] != "extension" || data["is_disabled"] == true {
        return Err("This listing is not an available Firefox extension".to_owned());
    }
    let guid = data["guid"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or("Missing Firefox add-on ID")?;
    let identifier = format!("amo:{guid}");
    if key != identifier
        && !key
            .strip_prefix("amo-slug:")
            .is_some_and(|slug| data["slug"] == slug)
    {
        return Err("Mozilla returned a different extension".to_owned());
    }
    let current = &data["current_version"];
    let version = current["version"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or("Missing Firefox version")?;
    let file = &current["file"];
    let id = file["id"].as_u64().ok_or("Missing Firefox file ID")?;
    let url = file["url"].as_str().ok_or("Missing Firefox download URL")?;
    let size = file["size"].as_u64().unwrap_or_default();
    let hash = file["hash"]
        .as_str()
        .and_then(|s| s.strip_prefix("sha256:"))
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or("Missing Firefox package checksum")?;
    if !url.starts_with(&format!("{FILES}{id}/"))
        || !(1..=MAX_BYTES).contains(&size)
        || file["status"] != "public"
    {
        return Err("Invalid or unavailable Firefox package".to_owned());
    }
    Ok(Package {
        identifier,
        version: version.to_owned(),
        url: url.to_owned(),
        size,
        hash: hash.to_owned(),
    })
}

impl Package {
    fn verify(&self, bytes: &[u8]) -> Result<(), String> {
        if bytes.len() as u64 != self.size
            || !bytes.starts_with(b"PK\x03\x04")
            || !self.hash.eq_ignore_ascii_case(&sha256(bytes))
        {
            return Err("Firefox package failed its size, ZIP or SHA-256 check".to_owned());
        }
        Ok(())
    }

    pub async fn install(self, installed: &[super::InstalledName]) -> Result<String, String> {
        let bytes = fetch_bytes(&self.url).await?;
        self.verify(&bytes)?;
        // An XPI is a ZIP. Use its verified digest as a safe cache filename.
        super::load_store_package(
            self.identifier,
            format!("amo-{}.zip", self.hash),
            bytes,
            installed,
        )
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const ZIP: &[u8] = b"PK\x03\x04example";

    fn fixture() -> Value {
        json!({
            "guid": "reader@example.org", "type": "extension", "slug": "reader",
            "name": {"en-US": "Reader"}, "ratings": {"average": 4.25},
            "current_version": {"version": "1.10", "file": {
                "id": 42, "size": ZIP.len(), "status": "public",
                "url": "https://addons.mozilla.org/firefox/downloads/file/42/reader.xpi",
                "hash": format!("sha256:{}", sha256(ZIP))
            }}
        })
    }

    #[test]
    fn firefox_store_keeps_identity_across_listing_changes() {
        let mut data = fixture();
        let install = package("amo-slug:reader", &data).unwrap();
        assert_eq!(install.identifier, "amo:reader@example.org");
        data["slug"] = json!("new-reader");
        data["name"] = json!("New Reader");
        let update = package(&install.identifier, &data).unwrap();
        assert!(super::super::version_newer(&update.version, "1.9"));
        assert!(package("amo:other@example.org", &data).is_err());
        assert!(package("amo-slug:reader", &data).is_err());
    }

    #[test]
    fn firefox_store_requires_a_public_verified_package() {
        let mut data = fixture();
        let install = package("amo-slug:reader", &data).unwrap();
        assert!(install.verify(ZIP).is_ok());
        assert!(install.verify(b"PK\x03\x04changed").is_err());
        assert!(install.verify(&ZIP[..4]).is_err());
        for (field, value) in [
            ("status", json!("disabled")),
            ("hash", json!(null)),
            (
                "url",
                json!("https://example.org/firefox/downloads/file/42/reader.xpi"),
            ),
            ("size", json!(MAX_BYTES + 1)),
        ] {
            let mut altered = fixture();
            altered["current_version"]["file"][field] = value;
            assert!(package("amo-slug:reader", &altered).is_err());
        }
        data["type"] = json!("theme");
        assert!(package("amo-slug:reader", &data).is_err());
    }
}
