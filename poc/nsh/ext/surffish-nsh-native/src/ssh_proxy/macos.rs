use std::cell::{Cell, RefCell};
use std::io::{self, Read};
use std::net::{Ipv4Addr, TcpStream};
use std::os::fd::AsRawFd;
use std::process::{Child, ChildStderr, Command, Stdio};
use std::rc::Rc;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use nsh_core::element::Local;
use nsh_core::prelude::*;
use tokio::sync::mpsc as events;

use super::{ProxyPhase, ProxyStatus, desired_config};
use crate::macos::apply_proxy;

const STARTUP_TIMEOUT: Duration = Duration::from_secs(20);
const POLL_INTERVAL: Duration = Duration::from_millis(100);
const RETRY_DELAYS: [u64; 6] = [1, 2, 5, 10, 20, 30];
const STDERR_LIMIT: usize = 8192;

struct Settings {
    target: String,
    port: u16,
    bind: &'static str,
}

impl Settings {
    fn parse(target: String, port: String, lan: bool) -> Result<Self, String> {
        let target = target.trim();
        if target.len() > 255
            || !target.starts_with(|ch: char| ch.is_ascii_alphanumeric())
            || !target
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"._@%+:-[]".contains(&byte))
        {
            return Err("Enter one SSH alias or user@host without spaces or options".to_owned());
        }
        let port = port
            .trim()
            .parse::<u16>()
            .ok()
            .filter(|port| *port > 0)
            .ok_or("Enter a port between 1 and 65535")?;
        Ok(Self {
            target: target.to_owned(),
            port,
            bind: if lan { "0.0.0.0" } else { "127.0.0.1" },
        })
    }
}

/// One status update on the supervisor's stream: a phase and its message,
/// or a `wake` — the kill switch or the site routes changed, so the running
/// tunnel re-settles the WebKit proxy configuration (and the frame need not
/// hear the re-report).
struct ProxyUpdate {
    phase: ProxyPhase,
    message: String,
    wake: bool,
}

#[derive(Default)]
struct State {
    status: RefCell<ProxyStatus>,
    worker: RefCell<Option<Worker>>,
    updates: RefCell<Option<Spawned<()>>>,
    next_listener: Cell<usize>,
    listeners: RefCell<Vec<(usize, Callback<ProxyStatus>)>>,
    /// The kill switch (Electron's proxy-kill-switch.ts): while on, a
    /// tunnel that drops keeps its proxy configuration in force.
    kill_switch: Cell<bool>,
    /// The site routes' Direct hosts (domain suffixes): they bypass the
    /// proxy, like Electron's per-site Direct rules.
    exclusions: RefCell<Vec<String>>,
    /// Whether the WebKit proxy configuration currently points at the
    /// tunnel's port (the single writer is the status stream's task).
    applied: Cell<bool>,
    /// The running tunnel's port, for a re-apply with no stream to ask.
    port: Cell<u16>,
    /// A setter asked for a re-apply even when the decision would not
    /// change (the route exclusions changed under a connected tunnel).
    force: Cell<bool>,
    /// The running stream's sender, so setters can wake it.
    wake_tx: RefCell<Option<events::UnboundedSender<ProxyUpdate>>>,
}

impl Local for State {
    fn close(&self) {
        if let Some(updates) = self.updates.take() {
            updates.cancel();
        }
        self.close_worker();
        self.wake_tx.borrow_mut().take();
        self.listeners.borrow_mut().clear();
    }
}

impl State {
    fn report(&self, phase: ProxyPhase, message: String, endpoint: Option<String>) {
        let status = ProxyStatus {
            phase,
            message,
            endpoint,
        };
        self.status.replace(status.clone());
        for (_, listener) in self.listeners.borrow().iter() {
            listener.post(status.clone());
        }
    }

    /// Re-settle the WebKit proxy configuration after a kill-switch or
    /// site-route change: the running status stream does it (its sender
    /// wakes it); with no stream, settle it here — the setters run on the
    /// main thread, which is where the configuration is applied.
    fn restyle(&self) {
        let mut woken = false;
        if let Some(sender) = self.wake_tx.borrow().as_ref() {
            let status = self.status.borrow();
            woken = sender
                .send(ProxyUpdate {
                    phase: status.phase,
                    message: status.message.clone(),
                    wake: true,
                })
                .is_ok();
        }
        if !woken {
            self.force.set(false);
            let want = desired_config(self.status.borrow().phase, self.kill_switch.get());
            if want != self.applied.get() {
                let exclusions = self.exclusions.borrow().clone();
                let _ = crate::macos::apply_proxy(want.then_some(self.port.get()), &exclusions);
                self.applied.set(want);
            }
        }
    }
}

/// The kill switch's setter: record it, then re-settle the configuration.
pub(super) fn set_kill_switch(enabled: bool, sys: System) {
    let state = sys.locals.get::<State>();
    state.kill_switch.set(enabled);
    state.force.set(true);
    state.restyle();
}

/// The site routes' setter: record the Direct hosts, then re-settle the
/// configuration (a connected tunnel re-applies it, so the exclusions take
/// effect without a restart).
pub(super) fn set_route_exclusions(hosts: String, sys: System) -> Result<(), String> {
    let parsed: Vec<String> = serde_json::from_str(&hosts)
        .map_err(|error| format!("The route exclusions must be a JSON array: {error}"))?;
    let state = sys.locals.get::<State>();
    state.exclusions.replace(
        parsed
            .into_iter()
            .map(|host| host.trim().to_lowercase())
            .filter(|host| !host.is_empty())
            .collect(),
    );
    state.force.set(true);
    state.restyle();
    Ok(())
}

struct Worker {
    cancel: Sender<()>,
    thread: JoinHandle<()>,
}

pub(super) fn status(sys: System) -> ProxyStatus {
    sys.locals.get::<State>().status.borrow().clone()
}

pub(super) fn on_status(listener: Callback<ProxyStatus>, sys: System) -> Stop {
    let state = sys.locals.get::<State>();
    let id = state.next_listener.get();
    state.next_listener.set(id.wrapping_add(1));
    state.listeners.borrow_mut().push((id, listener));
    let state = Rc::downgrade(&state);
    Stop::new(move || {
        if let Some(state) = state.upgrade() {
            state
                .listeners
                .borrow_mut()
                .retain(|(current, _)| *current != id);
        }
    })
}

pub(super) fn stop(sys: System) {
    let state = sys.locals.get::<State>();
    // Release the wake sender: held, it would keep the status stream's
    // channel open after the supervisor exits, and the stream would never
    // end (releasing the port and the worker with it).
    state.wake_tx.borrow_mut().take();
    if let Some(worker) = state.worker.borrow().as_ref() {
        state.report(ProxyPhase::Stopping, "Stopping OpenSSH…".to_owned(), None);
        let _ = worker.cancel.send(());
    }
}

pub(super) fn start(
    target: String,
    port: String,
    lan: bool,
    sys: System,
    cx: CallCx<'_>,
) -> Result<(), String> {
    let settings = Settings::parse(target, port, lan)?;
    let state = sys.locals.get::<State>();
    if state.worker.borrow().is_some() {
        return Err("Stop the current SSH tunnel before starting another".to_owned());
    }
    let port = settings.port;
    let (cancel, cancelled) = mpsc::channel();
    let (send, updates) = events::unbounded_channel();
    let thread = thread::Builder::new()
        .name("surffish-ssh".to_owned())
        .spawn({
            let sender = send.clone();
            move || supervise(settings, cancelled, sender)
        })
        .map_err(|error| format!("Could not start SSH supervisor: {error}"))?;
    state.worker.replace(Some(Worker { cancel, thread }));
    state.port.set(port);
    state.wake_tx.replace(Some(send));
    state.report(ProxyPhase::Connecting, "Starting OpenSSH…".to_owned(), None);

    cx.start(async move {
        // The status stream lives as long as the tunnel. Keep it on the
        // engine without marking the app busy for that entire period.
        let task = spawn(follow_updates(state.clone(), port, updates));
        state.updates.replace(Some(task));
    });
    Ok(())
}

async fn follow_updates(
    state: Rc<State>,
    port: u16,
    mut updates: events::UnboundedReceiver<ProxyUpdate>,
) {
    let mut routed = false;
    let outcome = loop {
        let Some(update) = updates.recv().await else {
            break if matches!(state.status.borrow().phase, ProxyPhase::Stopping) {
                (ProxyPhase::Stopped, String::new())
            } else {
                (ProxyPhase::Failed, "SSH supervisor exited".to_owned())
            };
        };
        if matches!(state.status.borrow().phase, ProxyPhase::Stopping) {
            continue;
        }
        let (phase, message, wake) = (update.phase, update.message, update.wake);
        // The kill switch's decision: while it is on, a tunnel that is down
        // or coming up keeps its proxy configuration in force, so requests
        // fail instead of leaking direct (Electron's request gate); a wake
        // re-settles after a kill-switch or site-route change.
        let want = desired_config(phase, state.kill_switch.get());
        let force = state.force.replace(false);
        if want != routed || force {
            let exclusions = state.exclusions.borrow().clone();
            let result =
                run_on_main_thread(move || apply_proxy(want.then_some(port), &exclusions)).await;
            match result {
                Ok(Ok(())) => routed = want,
                Ok(Err(error)) => break (ProxyPhase::Failed, error),
                Err(error) => break (ProxyPhase::Failed, error.to_string()),
            }
        }
        if matches!(phase, ProxyPhase::Failed) {
            // Terminal: the cleanup reports it (its own message), and the
            // kill switch may hold the configuration in force.
            break (phase, message);
        }
        if !wake && !matches!(phase, ProxyPhase::Stopping) {
            let connected = matches!(phase, ProxyPhase::Connected);
            let endpoint = connected.then(|| format!("socks5h://127.0.0.1:{port}"));
            state.report(phase, message, endpoint);
        }
    };

    // A terminal update (or a WebKit failure) must release the port before
    // Start is re-enabled — unless the kill switch holds a failed tunnel's
    // configuration in force (traffic stays blocked until Retry).
    let keep = state.kill_switch.get() && matches!(outcome.0, ProxyPhase::Failed);
    if routed && !keep {
        let _ = run_on_main_thread(|| apply_proxy(None, &[])).await;
    }
    state.close_worker();
    state.wake_tx.borrow_mut().take();
    let (phase, message) = if matches!(state.status.borrow().phase, ProxyPhase::Stopping) {
        (ProxyPhase::Stopped, String::new())
    } else {
        outcome
    };
    state.report(phase, message, None);
}

impl State {
    fn close_worker(&self) {
        if let Some(worker) = self.worker.take() {
            let _ = worker.cancel.send(());
            let _ = worker.thread.join();
        }
    }
}

fn supervise(
    settings: Settings,
    cancelled: Receiver<()>,
    updates: events::UnboundedSender<ProxyUpdate>,
) {
    let mut attempt = 0;
    loop {
        if updates
            .send(ProxyUpdate {
                phase: ProxyPhase::Connecting,
                message: format!("Connecting to {}…", settings.target),
                wake: false,
            })
            .is_err()
        {
            return;
        }
        let mut connected = false;
        let failure = match run_ssh(&settings, &cancelled, || {
            connected = true;
            let _ = updates.send(ProxyUpdate {
                phase: ProxyPhase::Connected,
                message: format!("Connected to {}", settings.target),
                wake: false,
            });
        }) {
            Ok(()) => return,
            Err(failure) => failure,
        };
        if !failure.retry {
            let _ = updates.send(ProxyUpdate {
                phase: ProxyPhase::Failed,
                message: failure.message,
                wake: false,
            });
            return;
        }
        if connected {
            attempt = 0;
        }
        let delay = RETRY_DELAYS[attempt];
        let message = format!("{} · Retry in {delay}s", failure.message);
        if updates.send(ProxyUpdate {
            phase: ProxyPhase::Retrying,
            message,
            wake: false,
        }).is_err()
            || cancelled.recv_timeout(Duration::from_secs(delay)) != Err(RecvTimeoutError::Timeout)
        {
            return;
        }
        attempt = (attempt + 1).min(RETRY_DELAYS.len() - 1);
    }
}

struct Failure {
    message: String,
    retry: bool,
}

impl Failure {
    fn terminal(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            retry: false,
        }
    }

    fn from_exit(status: std::process::ExitStatus, stderr: &[u8], connected: bool) -> Self {
        let text = String::from_utf8_lossy(stderr);
        let detail = text
            .lines()
            .rev()
            .map(str::trim)
            .find(|line| !line.is_empty() && !line.starts_with("debug"))
            .unwrap_or_default();
        let lower = text.to_ascii_lowercase();
        let terminal = [
            "permission denied",
            "host key verification failed",
            "remote host identification has changed",
            "too many authentication failures",
            "no matching ",
            "address already in use",
            "could not request local forwarding",
            "cannot listen to port",
            "bad configuration",
        ]
        .iter()
        .any(|reason| lower.contains(reason));
        let transient = [
            "timed out",
            "timeout",
            "connection reset",
            "connection closed",
            "closed by remote host",
            "broken pipe",
            "connection refused",
            "no route to host",
            "network is unreachable",
            "could not resolve hostname",
        ]
        .iter()
        .any(|reason| lower.contains(reason));
        Self {
            message: if detail.is_empty() {
                format!("OpenSSH exited ({status})")
            } else {
                detail.to_owned()
            },
            retry: !terminal && (connected || transient),
        }
    }
}

fn run_ssh(
    settings: &Settings,
    cancelled: &Receiver<()>,
    mut ready: impl FnMut(),
) -> Result<(), Failure> {
    let mut child = SshChild(
        Command::new("/usr/bin/ssh")
            .args([
                "-v",
                "-N",
                "-T",
                "-D",
                &format!("{}:{}", settings.bind, settings.port),
                "-o",
                "ExitOnForwardFailure=yes",
                "-o",
                "BatchMode=yes",
                "-o",
                "StrictHostKeyChecking=yes",
                "-o",
                "ControlPath=none",
                "-o",
                "ForkAfterAuthentication=no",
                "-o",
                "ConnectTimeout=10",
                "-o",
                "ServerAliveInterval=15",
                "-o",
                "ServerAliveCountMax=3",
                "--",
                &settings.target,
            ])
            .env("LC_ALL", "C")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| Failure::terminal(format!("Could not launch OpenSSH: {error}")))?,
    );

    let mut stderr = child.0.stderr.take().expect("stderr was piped");
    // SAFETY: the descriptor belongs to stderr and remains open here.
    if unsafe { libc::fcntl(stderr.as_raw_fd(), libc::F_SETFL, libc::O_NONBLOCK) } == -1 {
        return Err(Failure::terminal(format!(
            "Could not read OpenSSH diagnostics: {}",
            io::Error::last_os_error()
        )));
    }
    let deadline = Instant::now() + STARTUP_TIMEOUT;
    let listening = format!(
        "Local forwarding listening on {} port {}.",
        settings.bind, settings.port
    );
    let mut output = Vec::new();
    let mut connected = false;
    loop {
        let exited = child
            .0
            .try_wait()
            .map_err(|error| Failure::terminal(format!("Could not check OpenSSH: {error}")))?;
        read_stderr(&mut stderr, &mut output).map_err(|error| {
            Failure::terminal(format!("Could not read OpenSSH diagnostics: {error}"))
        })?;
        if let Some(status) = exited {
            return Err(Failure::from_exit(status, &output, connected));
        }
        if !connected {
            // SSH emits this only for its own successfully bound forward; it
            // enters the session after authentication and forward setup.
            let text = String::from_utf8_lossy(&output);
            if text
                .lines()
                .any(|line| line == format!("debug1: {listening}"))
                && text
                    .lines()
                    .any(|line| line == "debug1: Entering interactive session.")
                && TcpStream::connect_timeout(
                    &(Ipv4Addr::LOCALHOST, settings.port).into(),
                    POLL_INTERVAL,
                )
                .is_ok()
            {
                connected = true;
                ready();
            } else if Instant::now() >= deadline {
                return Err(Failure {
                    message: "OpenSSH did not open the SOCKS listener within 20s".to_owned(),
                    retry: true,
                });
            }
        }
        if cancelled.recv_timeout(POLL_INTERVAL) != Err(RecvTimeoutError::Timeout) {
            return Ok(());
        }
    }
}

fn read_stderr(stderr: &mut ChildStderr, output: &mut Vec<u8>) -> io::Result<()> {
    let mut buffer = [0; 4096];
    for _ in 0..8 {
        match stderr.read(&mut buffer) {
            Ok(0) => break,
            Ok(size) => {
                output.extend_from_slice(&buffer[..size]);
                if output.len() > STDERR_LIMIT {
                    output.drain(..output.len() - STDERR_LIMIT);
                }
            }
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => break,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

struct SshChild(Child);

impl Drop for SshChild {
    fn drop(&mut self) {
        if let Ok(Some(_)) = self.0.try_wait() {
            return;
        }
        // SAFETY: this owned child has not been reaped, so its PID cannot be recycled.
        unsafe { libc::kill(self.0.id() as libc::pid_t, libc::SIGTERM) };
        for _ in 0..10 {
            if let Ok(Some(_)) = self.0.try_wait() {
                return;
            }
            thread::sleep(Duration::from_millis(25));
        }
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
