//! Generic Keychain storage and native owner authentication. Bramble
//! uses only the authentication method and keeps its session in memory.
//!
//! The keychain is security-framework's generic-password store; Touch ID is
//! an `LAContext` reached with the raw runtime (its typed crate isn't in the
//! dependency tree).

use nsh_core::prelude::*;

/// The app's keychain entries and the biometric answer.
#[module]
pub struct Keychain;

#[cfg(target_os = "macos")]
#[module]
impl Keychain {
    /// Creates or updates the value under service/account.
    pub async fn store(service: String, account: String, value: String) -> Result<(), String> {
        macos::store(service, account, value).await
    }

    /// The stored value, or `null` when nothing is stored there.
    pub fn read(service: String, account: String) -> Option<String> {
        macos::read(&service, &account)
    }

    /// Touch ID (or the device's passcode): whether the policy passed.
    /// With `biometry_only`, the passcode fallback is disabled.
    pub async fn touch_id(biometry_only: bool) -> Result<bool, String> {
        macos::touch_id(biometry_only).await
    }
}

#[cfg(not(target_os = "macos"))]
#[module]
impl Keychain {
    /// As above; unavailable without the keychain.
    pub async fn store(_: String, _: String, _: String) -> Result<(), String> {
        Err("The keychain needs macOS".to_owned())
    }

    /// As above; empty without the keychain.
    pub fn read(_: String, _: String) -> Option<String> {
        None
    }

    /// As above; unavailable without Touch ID.
    pub async fn touch_id(_biometry_only: bool) -> Result<bool, String> {
        Err("Touch ID needs macOS".to_owned())
    }
}

#[cfg(target_os = "macos")]
mod macos {
    // The link keeps LAContext's class symbol available at link time.
    #[link(name = "LocalAuthentication", kind = "framework")]
    unsafe extern "C" {}

    use nsh_core::prelude::*;
    use nsh_platform_macos::objc2::{
        rc::Retained,
        runtime::{AnyObject, Bool},
        class, msg_send,
    };
    use nsh_platform_macos::objc2_foundation::{NSError, NSString};

    pub async fn store(
        service: String,
        account: String,
        value: String,
    ) -> Result<(), String> {
        let run = move || {
            security_framework::passwords::set_generic_password(
                &service,
                &account,
                value.as_bytes(),
            )
            .map_err(|error| {
                error
                    .message()
                    .unwrap_or_else(|| "the keychain write failed".to_owned())
            })
        };
        // The keychain itself is thread-safe; the hop keeps the module's
        // contract (its async fns may run off the main thread).
        run_on_main_thread(run)
            .await
            .map_err(|error| error.to_string())?
    }

    pub fn read(service: &str, account: &str) -> Option<String> {
        match security_framework::passwords::get_generic_password(service, account) {
            Ok(bytes) => String::from_utf8(bytes).ok(),
            Err(_) => None,
        }
    }

    // Device-owner authentication permits the device password as a fallback.
    pub async fn touch_id(biometry_only: bool) -> Result<bool, String> {
        let receiver = run_on_main_thread(move || {
            let (sender, receiver) = std::sync::mpsc::channel();
            let context_cls = class!(LAContext);
            let alloc: *mut AnyObject = unsafe { msg_send![context_cls, alloc] };
            let context: Retained<AnyObject> = unsafe {
                Retained::from_raw(msg_send![alloc, init])
                    .expect("LAContext init returned null")
            };
            let mut error: *mut NSError = std::ptr::null_mut();
            // LAPolicyDeviceOwnerAuthenticationWithBiometrics = 1.
            // LAPolicyDeviceOwnerAuthentication = 2 permits password fallback.
            let policy: i64 = if biometry_only { 1 } else { 2 };
            // SAFETY: LAContext documents this policy and NSError out parameter.
            let available: Bool = unsafe {
                msg_send![&*context, canEvaluatePolicy: policy, error: &mut error]
            };
            if !available.as_bool() {
                let detail = if error.is_null() {
                    "unknown reason".to_owned()
                } else {
                    unsafe { (&*error).localizedDescription().to_string() }
                };
                let _ = sender.send(Err(format!("Authentication unavailable: {detail}")));
                return receiver;
            }
            let block: block2::RcBlock<dyn Fn(Bool, *mut NSError)> =
                block2::RcBlock::new(move |success: Bool, error: *mut NSError| {
                    let result = if success.as_bool() {
                        Ok(true)
                    } else if error.is_null() {
                        Err("Authentication failed".to_owned())
                    } else {
                        Err(unsafe { (&*error).localizedDescription().to_string() })
                    };
                    let _ = sender.send(result);
                });
            let reason = NSString::from_str("Unlock Bramble");
            // SAFETY: the reply block has LAContext's documented signature.
            let _: () = unsafe {
                msg_send![&*context, evaluatePolicy: policy, localizedReason: &*reason, reply: &*block]
            };
            receiver
        })
        .await
        .map_err(|error| error.to_string())?;
        receiver
            .recv_timeout(std::time::Duration::from_secs(60))
            .map_err(|_| "the biometric prompt timed out".to_owned())?
    }
}
