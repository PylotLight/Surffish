//! Opt-in, pinned Bramble 1.47 Firefox adapter. Never trust a display name,
//! manifest ID, extension URL or registry entry as proof of identity.
use super::extensions::BRAMBLE_ID;
use nsh_platform_macos::{
    objc2::{rc::Retained, runtime::AnyObject},
    objc2_foundation::{NSError, NSString},
};
use objc2_web_kit::WKWebExtensionContext;
use sha2::{Digest, Sha256};
use std::{
    cell::RefCell,
    fs,
    os::unix::fs::DirBuilderExt,
    path::{Path, PathBuf},
};

const DIGEST: &str = "f1f19370c5830c0505ddc5f5e5fefd5104f8a2964e0de95bfe879a8c09d7ec84";
const MODULE: &str = "chunks/text-field-_Qq4FiS2.js";
const MARKER: &str = "function Vd(){return Bd.reachesOnlySecurityKeys===!0}";
const APP: &str = "com.pylotlight.surffish.touchid";

pub(super) struct Stage(pub PathBuf);

impl Drop for Stage {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

thread_local! {
    static ACTIVE: RefCell<Option<(Retained<WKWebExtensionContext>, Stage)>> = const { RefCell::new(None) };
}

pub(super) fn register(context: Retained<WKWebExtensionContext>, stage: Stage) {
    ACTIVE.with(|active| active.replace(Some((context, stage))));
    eprintln!("[extensions] Local Touch ID adapter loaded for the pinned Bramble build");
}

pub(super) fn unload(context: &WKWebExtensionContext) {
    ACTIVE.with(|active| {
        if active
            .borrow()
            .as_ref()
            .is_some_and(|(trusted, _)| std::ptr::eq(&**trusted, context))
        {
            active.take();
        }
    });
}

#[unsafe(no_mangle)]
extern "C" fn surffish_bramble_popup_pinned(pinned: bool) {
    super::extensions::set_popup_pinned(pinned);
}

pub(super) fn handle(
    application: Option<&NSString>,
    context: &WKWebExtensionContext,
    message: &AnyObject,
    reply: &block2::DynBlock<dyn Fn(*mut AnyObject, *mut NSError)>,
) -> bool {
    let trusted = ACTIVE.with(|active| {
        active
            .borrow()
            .as_ref()
            .is_some_and(|(trusted, _)| std::ptr::eq(&**trusted, context))
    });
    if !trusted || application.is_none_or(|id| id.to_string() != APP) {
        return false;
    }
    unsafe extern "C" {
        fn SurffishBrambleTouchID(
            message: *const AnyObject,
            context: *const WKWebExtensionContext,
            reply: *const std::ffi::c_void,
        );
    }
    // The ObjC function copies the reply block before returning. It checks
    // context.isLoaded again on the main thread before delivering a secret.
    unsafe { SurffishBrambleTouchID(message, context, std::ptr::from_ref(reply).cast()) };
    true
}

fn collect(root: &Path, relative: &Path, files: &mut Vec<PathBuf>) -> std::io::Result<()> {
    for item in fs::read_dir(root.join(relative))? {
        let item = item?;
        let path = relative.join(item.file_name());
        let kind = item.file_type()?;
        if kind.is_dir() {
            collect(root, &path, files)?;
        } else if kind.is_file() {
            if item.file_name() != ".DS_Store" {
                files.push(path);
            }
        } else {
            return Err(std::io::Error::other("unexpected link or special file"));
        }
    }
    Ok(())
}

fn stage(root: &Path) -> std::io::Result<Stage> {
    use std::io::Error;
    let mut paths = Vec::new();
    collect(root, Path::new(""), &mut paths)?;
    paths.sort_by(|a, b| a.as_os_str().cmp(b.as_os_str()));
    let mut nonce = [0u8; 16];
    ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut nonce)
        .map_err(|_| Error::other("no randomness for staging"))?;
    let folder =
        std::env::temp_dir().join(format!("surffish-bramble-{:x}", u128::from_ne_bytes(nonce)));
    fs::DirBuilder::new().mode(0o700).create(&folder)?;
    let stage = Stage(folder);
    let mut hash = Sha256::new();
    for path in paths {
        // Hash exactly the bytes that will be loaded, in sorted relative path order.
        let bytes = fs::read(root.join(&path))?;
        hash.update(path.as_os_str().as_encoded_bytes());
        hash.update([0]);
        hash.update(Sha256::digest(&bytes));
        let dest = stage.0.join(path);
        fs::create_dir_all(dest.parent().unwrap())?;
        fs::write(dest, bytes)?;
    }
    let digest: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if digest != DIGEST {
        return Err(Error::other(
            "Bramble resources differ from the pinned Firefox 1.47.0 release",
        ));
    }
    let module = stage.0.join(MODULE);
    let source = fs::read_to_string(&module)?;
    if source.matches(MARKER).count() != 1 {
        return Err(Error::other("unrecognized Bramble unlock backend"));
    }
    let adapter = include_str!("bramble_touch_id.js");
    let init = format!(
        r#"
if (globalThis.window === globalThis && window.top === window &&
    location.protocol === "webkit-extension:" &&
    ["/options.html","/popup.html"].includes(location.pathname)) {{
    const runtime = globalThis.browser?.runtime ?? globalThis.chrome?.runtime;
    if (typeof runtime?.sendNativeMessage === "function") {{
        Bd = ({adapter})(Bd, runtime.sendNativeMessage.bind(runtime));
    }}
}}
{MARKER}"#
    );
    fs::write(module, source.replacen(MARKER, &init, 1))?;
    let manifest_path = stage.0.join("manifest.json");
    let mut manifest: serde_json::Value = serde_json::from_slice(&fs::read(&manifest_path)?)?;
    manifest["optional_permissions"]
        .as_array_mut()
        .unwrap()
        .retain(|p| p != "nativeMessaging");
    manifest["permissions"]
        .as_array_mut()
        .unwrap()
        .push("nativeMessaging".into());
    fs::write(manifest_path, serde_json::to_vec(&manifest)?)?;
    Ok(stage)
}

pub(super) fn prepare(path: &str, id: Option<&str>) -> Option<Stage> {
    if std::env::var("SURFFISH_BRAMBLE_TOUCH_ID").as_deref() != Ok("1")
        || id.is_some_and(|id| id != BRAMBLE_ID)
        || !Path::new(path).ends_with("extensions/bramble")
    {
        return None;
    }
    match stage(Path::new(path)) {
        Ok(stage) => Some(stage),
        Err(error) => {
            eprintln!("[extensions] Native Bramble Touch ID disabled: {error}");
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unrelated_extension_is_never_authorized() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/test-ext");
        assert!(stage(&root).is_err());
    }

    #[test]
    #[ignore = "requires the locally staged pinned Bramble release"]
    fn stage_real_bramble() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../extensions/bramble");
        let result = stage(&root).unwrap();
        let source = fs::read_to_string(result.0.join(MODULE)).unwrap();
        assert!(source.contains("withSurffishTouchID"));
        assert!(
            !fs::read_to_string(root.join(MODULE))
                .unwrap()
                .contains("withSurffishTouchID")
        );
        let manifest = fs::read_to_string(result.0.join("manifest.json")).unwrap();
        assert_eq!(manifest.matches("nativeMessaging").count(), 1);
        // Parse the transformed module without running vendor code or touching a vault.
        let check = std::process::Command::new("bun")
            .arg("-e")
            .arg("new Bun.Transpiler({loader: 'js'}).transformSync(await Bun.file(process.argv[1]).text())")
            .arg(result.0.join(MODULE))
            .status()
            .unwrap();
        assert!(check.success());
    }
}
