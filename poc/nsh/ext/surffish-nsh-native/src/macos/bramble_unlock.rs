//! Opt-in, process-local Bramble unlock. No password crosses the NSH module API.
use super::*;
use ring::{
    aead,
    rand::{SecureRandom, SystemRandom},
};
use std::sync::Mutex;
use zeroize::Zeroizing;

struct Slot {
    key: Zeroizing<[u8; 32]>,
    sealed: Vec<u8>,
    biometry_only: bool,
}

impl Slot {
    fn new(password: &str, biometry_only: bool) -> Result<Self, String> {
        let mut key = Zeroizing::new([0; 32]);
        SystemRandom::new()
            .fill(&mut *key)
            .map_err(|_| "No session key")?;
        let mut sealed = password.as_bytes().to_vec();
        // A fresh random key for each enrollment, used for exactly one seal.
        Self::cipher(&key)?
            .seal_in_place_append_tag(
                aead::Nonce::assume_unique_for_key([0; 12]),
                aead::Aad::empty(),
                &mut sealed,
            )
            .map_err(|_| "Could not protect Bramble password")?;
        Ok(Self {
            key,
            sealed,
            biometry_only,
        })
    }

    fn cipher(key: &[u8; 32]) -> Result<aead::LessSafeKey, String> {
        aead::UnboundKey::new(&aead::AES_256_GCM, key)
            .map(aead::LessSafeKey::new)
            .map_err(|_| "Invalid session key".to_owned())
    }

    fn open(&self) -> Result<Zeroizing<String>, String> {
        let mut bytes = Zeroizing::new(self.sealed.clone());
        let plain = Self::cipher(&self.key)?
            .open_in_place(
                aead::Nonce::assume_unique_for_key([0; 12]),
                aead::Aad::empty(),
                &mut bytes,
            )
            .map_err(|_| "Cannot open Bramble session")?;
        Ok(Zeroizing::new(
            std::str::from_utf8(plain)
                .map_err(|_| "Invalid password")?
                .to_owned(),
        ))
    }
}

static SESSION: Mutex<(u64, Option<Slot>)> = Mutex::new((0, None));

pub fn forget_bramble() {
    let mut state = SESSION.lock().unwrap();
    state.0 += 1;
    state.1 = None;
}

pub async fn bramble_unlock(
    enroll: bool,
    biometry_only: bool,
    x: f64,
    y: f64,
) -> Result<String, String> {
    let (generation, policy) = {
        let mut state = SESSION.lock().unwrap();
        state.0 += 1;
        let policy = if enroll {
            state.1 = None;
            biometry_only
        } else {
            let Some(slot) = &state.1 else {
                return Ok("expired".into());
            };
            slot.biometry_only || biometry_only
        };
        (state.0, policy)
    };
    if !crate::keychain::Keychain::touch_id(policy).await? {
        return Err("Authentication cancelled".into());
    }
    if SESSION.lock().unwrap().0 != generation {
        return Ok("expired".into());
    }
    super::super::perform_action(BRAMBLE_ID.to_owned(), x, y).await?;
    // WebKit creates the popup and navigates its view asynchronously.
    for _ in 0..35 {
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        let receiver = nsh_core::prelude::run_on_main_thread(move || {
            let Some(context) = context_for_identifier(BRAMBLE_ID) else {
                return Ok(None);
            };
            let Some(view) = POPUP.with(|popup| {
                popup
                    .borrow()
                    .as_ref()
                    .filter(|popup| popup.isShown())
                    .and_then(|popup| popup.contentViewController())
                    .and_then(|controller| find_web_view(&controller.view()))
            }) else {
                return Ok(None);
            };
            let Some(base) = (unsafe { context.baseURL() }).absoluteString() else {
                return Ok(None);
            };
            let url = format!("{}/popup.html", base.to_string().trim_end_matches('/'));
            if !url.starts_with("webkit-extension://")
                || unsafe { view.URL() }
                    .and_then(|u| u.absoluteString())
                    .is_none_or(|s| s.to_string().split('#').next() != Some(url.as_str()))
            {
                return Ok(None);
            }
            let state = SESSION.lock().unwrap();
            if state.0 != generation {
                return Err("Enrollment changed".to_owned());
            }
            let password = if enroll {
                Zeroizing::new(String::new())
            } else {
                state.1.as_ref().ok_or("Session ended")?.open()?
            };
            let expected = NSString::from_str(&url);
            let secret = NSString::from_str(&password);
            let expected_key = NSString::from_str("expected");
            let secret_key = NSString::from_str("secret");
            let args = NSDictionary::<NSString, AnyObject>::from_slices(
                &[&*expected_key, &*secret_key],
                &[&*expected, &*secret],
            );
            let (tx, rx) = tokio::sync::oneshot::channel();
            let sender = RefCell::new(Some(tx));
            let block: RcBlock<dyn Fn(*mut AnyObject, *mut NSError)> =
                RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
                    if let Some(sender) = sender.borrow_mut().take() {
                        let result = if error.is_null() && !value.is_null() {
                            // The script always returns a string. Preserve embedded NULs.
                            let object = unsafe { &*value };
                            Zeroizing::new(
                                object
                                    .downcast_ref::<NSString>()
                                    .map(|s| s.to_string())
                                    .unwrap_or_default(),
                            )
                        } else {
                            Zeroizing::new(String::new())
                        };
                        let _ = sender.send(result);
                    }
                });
            unsafe {
                let world = objc2_web_kit::WKContentWorld::worldWithName(
                    &NSString::from_str("Surffish.Bramble"),
                    MainThreadMarker::new().unwrap(),
                );
                view.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                    &NSString::from_str(include_str!("bramble_unlock.js")),
                    Some(&args),
                    None,
                    &world,
                    Some(&block),
                );
            }
            Ok::<_, String>(Some(rx))
        })
        .await
        .map_err(|e| e.to_string())??;
        let Some(receiver) = receiver else { continue };
        let result = tokio::time::timeout(std::time::Duration::from_secs(75), receiver)
            .await
            .map_err(|_| "Bramble timed out")?
            .map_err(|_| "Bramble closed")?;
        let mut state = SESSION.lock().unwrap();
        if state.0 != generation {
            return Ok("expired".into());
        }
        if enroll {
            if let Some(password) = result.strip_prefix("enroll:").filter(|p| !p.is_empty()) {
                state.1 = Some(Slot::new(password, policy)?);
                return Ok("armed".into());
            }
        } else if result.as_str() == "unlocked" {
            return Ok("unlocked".into());
        } else if result.as_str() == "rejected" {
            state.1 = None;
            return Ok("expired".into());
        }
        return Err("Lock Bramble and try again, or unlock manually.".into());
    }
    Err("Bramble popup unavailable".into())
}

#[cfg(test)]
mod tests {
    use super::Slot;
    #[test]
    fn session_preserves_password_and_rejects_changed_data() {
        let password = "  🐟 ' \\ \0 ";
        let mut slot = Slot::new(password, true).unwrap();
        assert_eq!(slot.open().unwrap().as_str(), password);
        slot.sealed[0] ^= 1;
        assert!(slot.open().is_err());
    }
}
