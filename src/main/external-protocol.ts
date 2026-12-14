import { shell } from "electron";

/**
 * Hand a validated external-app URL to the OS (mail, dialer, chat/meeting apps, …). Callers pass
 * only URLs shared/navigation.ts classified as external (never a denylisted scheme) and only
 * where the user consented: typed in the address bar, clicked under the page-safe scheme list,
 * or allowed by the site's "Open external apps" switch. A missing handler rejects; the tab simply
 * stays where it was.
 */
export function openExternalProtocol(url: string): void {
  void shell
    .openExternal(url)
    .catch((error: unknown) =>
      console.warn("Could not open external link:", error),
    );
}
