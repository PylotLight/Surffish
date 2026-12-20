use nsh_core::prelude::*;

/// The managed system OpenSSH SOCKS5 proxy.
#[module]
pub struct SshProxy;

/// The kill switch's configuration decision: which proxy configuration
/// WebKit should hold for a tunnel in this phase. A connected tunnel always
/// routes; while the kill switch is on, a tunnel that is down or coming up
/// keeps its (dead) proxy in force, so requests fail instead of leaking
/// direct — Electron's `proxy-kill-switch.ts` in one line. Pure, so it is
/// unit-testable.
pub(crate) fn desired_config(phase: ProxyPhase, kill_switch: bool) -> bool {
    match phase {
        ProxyPhase::Connected => true,
        ProxyPhase::Connecting | ProxyPhase::Retrying | ProxyPhase::Failed => {
            kill_switch
        }
        ProxyPhase::Stopping | ProxyPhase::Stopped => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_connected_tunnel_always_routes() {
        assert!(desired_config(ProxyPhase::Connected, false));
        assert!(desired_config(ProxyPhase::Connected, true));
    }

    #[test]
    fn a_down_tunnel_routes_only_while_the_kill_switch_is_on() {
        for phase in [
            ProxyPhase::Connecting,
            ProxyPhase::Retrying,
            ProxyPhase::Failed,
        ] {
            assert!(!desired_config(phase, false));
            assert!(desired_config(phase, true));
        }
    }

    #[test]
    fn a_stopped_tunnel_never_routes() {
        assert!(!desired_config(ProxyPhase::Stopping, true));
        assert!(!desired_config(ProxyPhase::Stopped, true));
    }
}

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

    /// The proxy kill switch (Electron's `proxy-kill-switch.ts`): while on,
    /// a tunnel that drops keeps its proxy configuration in force, so page
    /// requests fail instead of going out direct; traffic resumes when the
    /// tunnel is back. Off again, the proxy falls open as it always did.
    pub fn set_kill_switch(enabled: bool, sys: System) {
        #[cfg(target_os = "macos")]
        macos::set_kill_switch(enabled, sys);
        #[cfg(not(target_os = "macos"))]
        let _ = (enabled, sys);
    }

    /// The site routes' Direct hosts (a JSON array of domain suffixes): they
    /// bypass the proxy, as Electron's per-site Direct rules keep working
    /// while the kill switch blocks. Re-applies the running configuration.
    pub fn set_route_exclusions(hosts: String, sys: System) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        return macos::set_route_exclusions(hosts, sys);

        #[cfg(not(target_os = "macos"))]
        {
            let _ = (hosts, sys);
            Ok(())
        }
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
