import {
  powerMonitor,
  WebContentsView,
  type BaseWindow,
  type Rectangle,
} from "electron";
import { prerenderUrlSkip } from "../shared/omnibox-prerender";
import { getProxyGuardStatus } from "./proxy-kill-switch";
import { bindContentsToWindow } from "./window-scope";
import { prewakingPages } from "./tab-visibility";

type History = { entries: Electron.NavigationEntry[]; index: number };

interface Target {
  id: string;
  window: BaseWindow;
  url: string;
  history: History | null;
  bounds: Rectangle;
  preferences: Electron.WebPreferences;
  ready: () => Promise<void>;
  stillEligible: () => boolean;
}

interface Prewake {
  target: Target;
  view: WebContentsView;
  loaded: boolean;
  cleanup: () => void;
}

let active: Prewake | null = null;
const MAX_PREWAKE_MS = 5_000;

export function tabPrewakeAllowed(): boolean {
  try {
    return !powerMonitor.isOnBatteryPower() && !getProxyGuardStatus().blocking;
  } catch {
    return false;
  }
}

export function cancelTabPrewake(id?: string, window?: BaseWindow): void {
  const job = active;
  if (
    !job ||
    (id && job.target.id !== id) ||
    (window && job.target.window !== window)
  )
    return;
  active = null;
  job.cleanup();
  if (!job.view.webContents.isDestroyed()) job.view.webContents.close();
}

export function cancelOtherTabPrewake(id: string): void {
  if (active && active.target.id !== id) cancelTabPrewake();
}

export function startTabPrewake(target: Target): void {
  if (active?.target.id === target.id) return;
  cancelTabPrewake();
  if (
    !tabPrewakeAllowed() ||
    prerenderUrlSkip(target.url) ||
    // Query and fragment routes can carry actions or credentials that a path heuristic misses.
    new URL(target.url).search ||
    new URL(target.url).hash
  )
    return;
  const view = new WebContentsView({ webPreferences: target.preferences });
  view.setVisible(false);
  view.setBounds(target.bounds);
  const contents = view.webContents;
  prewakingPages.add(contents);
  const session = contents.session;
  bindContentsToWindow(contents, target.window);
  contents.setAudioMuted(true);
  contents.setWindowOpenHandler(() => ({ action: "deny" }));

  const cancel = (): void => {
    if (active === job) cancelTabPrewake();
  };
  const denyNavigation = (event: Electron.Event): void => {
    event.preventDefault();
    job.loaded = false;
    setImmediate(cancel);
  };
  const denyRedirect = (
    event: Electron.Event,
    _url: string,
    _inPlace: boolean,
    mainFrame: boolean,
  ): void => {
    if (mainFrame) denyNavigation(event);
  };
  const denyDownload = (
    event: Electron.Event,
    _item: Electron.DownloadItem,
    from: Electron.WebContents,
  ): void => {
    if (from === contents) denyNavigation(event);
  };
  contents.on("will-navigate", denyNavigation);
  contents.on("will-redirect", denyRedirect);
  contents.on("did-navigate-in-page", cancel);
  contents.on("render-process-gone", cancel);
  contents.once("destroyed", cancel);
  session.prependListener("will-download", denyDownload);
  target.window.on("blur", cancel);
  target.window.on("hide", cancel);
  target.window.on("minimize", cancel);
  target.window.once("closed", cancel);
  const timer = setTimeout(cancel, MAX_PREWAKE_MS);
  timer.unref();
  const job: Prewake = {
    target,
    view,
    loaded: false,
    cleanup: () => {
      clearTimeout(timer);
      session.off("will-download", denyDownload);
      target.window.off("blur", cancel);
      target.window.off("hide", cancel);
      target.window.off("minimize", cancel);
      target.window.off("closed", cancel);
      if (contents.isDestroyed()) return;
      contents.off("will-navigate", denyNavigation);
      contents.off("will-redirect", denyRedirect);
      contents.off("did-navigate-in-page", cancel);
      contents.off("render-process-gone", cancel);
      contents.off("destroyed", cancel);
    },
  };
  active = job;
  void target
    .ready()
    .then(async () => {
      if (active !== job) return;
      if (!target.stillEligible() || !tabPrewakeAllowed()) {
        cancel();
        return;
      }
      if (target.history)
        await contents.navigationHistory.restore(target.history);
      else await contents.loadURL(target.url);
      if (active !== job) return;
      if (contents.getURL() !== target.url) cancel();
      else job.loaded = true;
    })
    .catch(cancel);
}

/** Only a completely loaded, still-matching page can replace the normal wake path. */
export function takeTabPrewake(
  id: string,
  window: BaseWindow,
  url: string,
  session: Electron.Session,
  history: History | null,
): WebContentsView | null {
  const job = active;
  if (!job || job.target.id !== id) return null;
  const contents = job.view.webContents;
  if (
    !job.loaded ||
    contents.isDestroyed() ||
    contents.isLoadingMainFrame() ||
    contents.getURL() !== url ||
    contents.session !== session ||
    job.target.window !== window ||
    job.target.history !== history ||
    !job.target.stillEligible() ||
    !tabPrewakeAllowed()
  ) {
    cancelTabPrewake(id);
    return null;
  }
  active = null;
  job.cleanup();
  prewakingPages.delete(contents);
  return job.view;
}
