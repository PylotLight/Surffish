//! The site-data bridge behind Settings → Privacy: the persistent
//! `WKWebsiteDataStore`'s per-site records (the hosts WebKit groups data
//! under, their data classes and their cookie counts) and their clearing.
//!
//! - `SiteData.list` reads the store as JSON:
//!   `{"sites":[{"host":…,"cookies":…,"classes":["cookies","cache",…]}]}`.
//! - `SiteData.clearSite` forgets one host's records (every data class),
//!   `SiteData.clearAll` forgets every site's. Both answer with the store
//!   as it is afterwards, so the frame refreshes from the answer.
//!
//! Private tabs keep their data in the process-wide non-persistent store
//! (nothing on disk to list), like Electron's private sessions; the lists
//! here are the persistent store's only.

use nsh_core::prelude::*;

/// Per-site web data: inspection and clearing.
#[module]
pub struct SiteData;

#[cfg(target_os = "macos")]
#[module]
impl SiteData {
    /// The persistent store's per-site records as JSON.
    pub async fn list() -> Result<String, String> {
        macos::run(None, false).await
    }

    /// Forget one site's data (its WebKit data record), answering with the
    /// store as it is afterwards. A host with no record is a no-op.
    pub async fn clear_site(host: String) -> Result<String, String> {
        macos::run(Some(host), false).await
    }

    /// Forget every site's data, answering with the store as it is
    /// afterwards (an empty list).
    pub async fn clear_all() -> Result<String, String> {
        macos::run(None, true).await
    }
}

#[cfg(not(target_os = "macos"))]
#[module]
impl SiteData {
    /// As above; unavailable where WebKit has no website data store.
    pub async fn list() -> Result<String, String> {
        Err("The website data store needs macOS".to_owned())
    }

    /// As above; unavailable where WebKit has no website data store.
    pub async fn clear_site(_host: String) -> Result<String, String> {
        Err("The website data store needs macOS".to_owned())
    }

    /// As above; unavailable where WebKit has no website data store.
    pub async fn clear_all() -> Result<String, String> {
        Err("The website data store needs macOS".to_owned())
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::ptr::NonNull;
    use std::sync::mpsc::{Receiver, Sender};
    use std::time::Duration;

    use nsh_core::prelude::*;
    use nsh_platform_macos::objc2::{rc::Retained, MainThreadMarker};
    use nsh_platform_macos::objc2_foundation::{NSArray, NSHTTPCookie};
    use objc2_web_kit::{WKWebsiteDataRecord, WKWebsiteDataStore};
    use serde::Serialize;

    /// One site's row of the store: its host, its cookie count and the
    /// data classes WebKit reports for it.
    #[derive(Serialize)]
    struct SiteRow {
        host: String,
        cookies: usize,
        classes: Vec<String>,
    }

    #[derive(Serialize)]
    struct SiteList {
        sites: Vec<SiteRow>,
    }

    /// How long a store read may take before the frame is told.
    const STORE_TIMEOUT: Duration = Duration::from_secs(10);

    /// The data class a WebKit website data type belongs to, or `None` for
    /// the types the frame does not show (service workers, media keys, …).
    /// WebKit reports the constant names ("WKWebsiteDataTypeCookies"); the
    /// bare names stay accepted.
    fn class_of(type_name: &str) -> Option<&'static str> {
        let name = type_name
            .strip_prefix("WKWebsiteDataType")
            .unwrap_or(type_name)
            .to_lowercase();
        match name.as_str() {
            "cookies" => Some("cookies"),
            "diskcache" | "fetchcache" | "memorycache" | "offlinewebapplicationcache" => {
                Some("cache")
            }
            "localstorage" | "sessionstorage" | "websqldatabases" | "filesystem" => {
                Some("storage")
            }
            "indexeddbdatabases" => Some("indexeddb"),
            _ => None,
        }
    }

    /// A cookie's domain, normalised the way the frame compares hosts
    /// (no leading dot, lower case).
    fn cookie_domain(cookie: &NSHTTPCookie) -> String {
        cookie
            .domain()
            .to_string()
            .trim_start_matches('.')
            .to_lowercase()
    }

    /// Whether a cookie belongs to `host` the way the frame's cookie
    /// matching does: its own host, a subdomain of it, or a parent-domain
    /// cookie covering it.
    fn cookie_matches(cookie_domain: &str, host: &str) -> bool {
        cookie_domain == host
            || cookie_domain.ends_with(&format!(".{host}"))
            || host.ends_with(&format!(".{cookie_domain}"))
    }

    /// Builds the listing from the store's records and cookies.
    fn build_list(
        records: &[Retained<WKWebsiteDataRecord>],
        cookies: &[Retained<NSHTTPCookie>],
    ) -> String {
        let domains: Vec<String> = cookies.iter().map(|cookie| cookie_domain(cookie)).collect();
        let mut sites: Vec<SiteRow> = records
            .iter()
            .map(|record| {
                // SAFETY: the record outlives the call.
                let (host, data_types) = unsafe {
                    (
                        record.displayName().to_string().to_lowercase(),
                        record.dataTypes(),
                    )
                };
                let mut classes: Vec<String> = Vec::new();
                for type_name in data_types.iter() {
                    if let Some(class) = class_of(&type_name.to_string()) {
                        let class = class.to_string();
                        if !classes.contains(&class) {
                            classes.push(class);
                        }
                    }
                }
                classes.sort();
                SiteRow {
                    cookies: domains
                        .iter()
                        .filter(|domain| cookie_matches(domain, &host))
                        .count(),
                    host,
                    classes,
                }
            })
            .collect();
        sites.sort_by(|a, b| a.host.cmp(&b.host));
        serde_json::to_string(&SiteList { sites })
            .unwrap_or_else(|_| "{\"sites\":[]}".to_owned())
    }

    /// Lists the store once its records (and, with them, the cookies) have
    /// been read. Runs on the main thread.
    fn list_store(store: &Retained<WKWebsiteDataStore>, sender: Sender<Result<String, String>>) {
        // The blocks below own their store: a borrow would not be 'static.
        let store = store.clone();
        let mtm = MainThreadMarker::new().expect("the store runs on the main thread");
        // SAFETY: the marker came from this thread.
        let types = unsafe { WKWebsiteDataStore::allWebsiteDataTypes(mtm) };
        let cookies_sender = sender.clone();
        // The block owns its store: the call below still needs this one.
        let store_for_block = store.clone();
        let record_block: block2::RcBlock<dyn Fn(NonNull<NSArray<WKWebsiteDataRecord>>)> =
            block2::RcBlock::new(move |records: NonNull<NSArray<WKWebsiteDataRecord>>| {
                let records: Vec<Retained<WKWebsiteDataRecord>> =
                    unsafe { records.as_ref() }.iter().collect();
                // SAFETY: the store outlives the call; WebKit keeps the
                // block until it answers.
                let cookie_store = unsafe { store_for_block.httpCookieStore() };
                // The inner block moves its own copy of the sender, so this
                // one stays callable (Fn) if WebKit ever calls it twice.
                let answer = cookies_sender.clone();
                let cookie_block: block2::RcBlock<dyn Fn(NonNull<NSArray<NSHTTPCookie>>)> =
                    block2::RcBlock::new(move |cookies: NonNull<NSArray<NSHTTPCookie>>| {
                        let cookies: Vec<Retained<NSHTTPCookie>> =
                            unsafe { cookies.as_ref() }.iter().collect();
                        let sender = answer.clone();
                        let _ = sender.send(Ok(build_list(&records, &cookies)));
                    });
                // SAFETY: the cookie store outlives the call; WebKit keeps
                // the block until it answers.
                unsafe { cookie_store.getAllCookies(&*cookie_block) };
            });
        // SAFETY: the store and the type set outlive the call; WebKit keeps
        // the block until it answers.
        unsafe { store.fetchDataRecordsOfTypes_completionHandler(&types, &*record_block) };
    }

    /// Removes `records`' data (every type), then lists the store. Empty
    /// targets skip the removal and list straight away.
    fn remove_then_list(
        store: &Retained<WKWebsiteDataStore>,
        records: Vec<Retained<WKWebsiteDataRecord>>,
        sender: Sender<Result<String, String>>,
    ) {
        if records.is_empty() {
            list_store(store, sender);
            return;
        }
        // The block below owns its store: a borrow would not be 'static.
        let store = store.clone();
        let mtm = MainThreadMarker::new().expect("the store runs on the main thread");
        // SAFETY: the marker came from this thread.
        let types = unsafe { WKWebsiteDataStore::allWebsiteDataTypes(mtm) };
        let targets = NSArray::from_retained_slice(&records);
        let remove_sender = sender.clone();
        // The block owns its store: the call below still needs this one.
        let store_for_block = store.clone();
        let done: block2::RcBlock<dyn Fn()> = block2::RcBlock::new(move || {
            let sender = remove_sender.clone();
            list_store(&store_for_block, sender);
        });
        // SAFETY: the store, the type set and the target array outlive the
        // call; WebKit keeps the block until it answers.
        unsafe {
            store.removeDataOfTypes_forDataRecords_completionHandler(
                &types,
                &targets,
                &*done,
            )
        };
    }

    /// The shared body: `host` names one site to clear, `all` clears every
    /// site's, and neither clears (the plain listing) when both are false.
    pub async fn run(host: Option<String>, all: bool) -> Result<String, String> {
        let receiver: Receiver<Result<String, String>> = run_on_main_thread(move || {
            let (sender, receiver) = std::sync::mpsc::channel();
            let Some(mtm) = MainThreadMarker::new() else {
                // A headless engine runs module calls on a thread with no
                // AppKit main thread; the store belongs to one, so say so
                // rather than panic (the frame reports the error).
                let _ = sender.send(Err(
                    "the website data store needs the app's main thread".to_owned(),
                ));
                return receiver;
            };
            // SAFETY: the marker came from this thread.
            let store = unsafe { WKWebsiteDataStore::defaultDataStore(mtm) };
            // SAFETY: the marker came from this thread.
            let types = unsafe { WKWebsiteDataStore::allWebsiteDataTypes(mtm) };
            let store_for_block = store.clone();
            let fetch_sender = sender.clone();
            let record_block: block2::RcBlock<dyn Fn(NonNull<NSArray<WKWebsiteDataRecord>>)> =
                block2::RcBlock::new(move |records: NonNull<NSArray<WKWebsiteDataRecord>>| {
                    let all_records: Vec<Retained<WKWebsiteDataRecord>> =
                        unsafe { records.as_ref() }.iter().collect();
                    if all {
                        let sender = fetch_sender.clone();
                        remove_then_list(&store_for_block, all_records, sender);
                        return;
                    }
                    let targets: Vec<Retained<WKWebsiteDataRecord>> = match &host {
                        Some(wanted) => {
                            let wanted = wanted.to_lowercase();
                            all_records
                                .iter()
                                .filter(|record| {
                                    // SAFETY: the record outlives the call.
                                    unsafe { record.displayName() }
                                        .to_string()
                                        .to_lowercase()
                                        == wanted
                                })
                                .cloned()
                                .collect()
                        }
                        None => Vec::new(),
                    };
                    let sender = fetch_sender.clone();
                    remove_then_list(&store_for_block, targets, sender);
                });
            // SAFETY: the store and the type set outlive the call; WebKit
            // keeps the block until it answers.
            unsafe {
                store.fetchDataRecordsOfTypes_completionHandler(&types, &*record_block)
            };
            receiver
        })
        .await
        .map_err(|error| error.to_string())?;
        receiver
            .recv_timeout(STORE_TIMEOUT)
            .map_err(|_| "the website data store did not answer".to_owned())?
    }
}