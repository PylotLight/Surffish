use nsh_core::prelude::*;

/// The managed system OpenSSH SOCKS5 proxy.
#[module]
pub struct SshProxy;

/// Current SSH state and the address local apps can use when connected.
#[derive(Clone, Default, JsObject)]
pub struct ProxyStatus {
    phase: ProxyPhase,
    message: String,
    endpoint: Option<String>,
}

#[derive(Clone, Copy, Default, PropEnum)]
pub enum ProxyPhase {
    #[default]
    Stopped,
    Connecting,
    Connected,
    Retrying,
    Stopping,
    Failed,
}

#[module]
impl SshProxy {
    /// The host alias supplied in SURFFISH_SSH_TARGET, if any.
    pub fn default_target() -> String {
        std::env::var("SURFFISH_SSH_TARGET").unwrap_or_default()
    }

    /// Start one tunnel. The target is an OpenSSH alias or user@host.
    pub fn start(
        target: String,
        port: String,
        lan: bool,
        sys: System,
        cx: CallCx<'_>,
    ) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        return macos::start(target, port, lan, sys, cx);

        #[cfg(not(target_os = "macos"))]
        {
            let _ = (target, port, lan, sys, cx);
            Err("The SSH proxy in this PoC requires macOS".to_owned())
        }
    }

    /// Stop OpenSSH and remove the WebKit proxy.
    pub fn stop(sys: System) {
        #[cfg(target_os = "macos")]
        macos::stop(sys);
        #[cfg(not(target_os = "macos"))]
        let _ = sys;
    }

    /// A synchronous snapshot; subscribe with onStatus for later changes.
    pub fn status(sys: System) -> ProxyStatus {
        #[cfg(target_os = "macos")]
        return macos::status(sys);

        #[cfg(not(target_os = "macos"))]
        {
            let _ = sys;
            ProxyStatus::default()
        }
    }

    /// Subscribe to changes. Returns an unsubscribe function.
    pub fn on_status(listener: Callback<ProxyStatus>, sys: System) -> Stop {
        #[cfg(target_os = "macos")]
        return macos::on_status(listener, sys);

        #[cfg(not(target_os = "macos"))]
        {
            let _ = (listener, sys);
            Stop::default()
        }
    }
}

#[cfg(target_os = "macos")]
mod macos;
