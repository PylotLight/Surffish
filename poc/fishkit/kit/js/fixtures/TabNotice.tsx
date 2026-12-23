/** @jsx h */
/** @jsxFrag Fragment */

// Ports src/renderer/src/views/TabInterstitial.tsx to the FishKit JSX
// factory and native action bridge. React state, CSS classes and window.api
// become explicit values; the rendered tree and action names stay comparable.

type VNode = {
  type: string;
  props: Record<string, unknown>;
  children: VNode[];
};
type Interstitial =
  | { kind: "crashed"; label: string; reason: string; repeated?: boolean }
  | { kind: "unresponsive" }
  | {
      kind: "https";
      host: string;
      source: "typed" | "https-only";
      error: string;
      remember?: boolean;
    };
type Action = "reload" | "wait" | "kill" | "continue-http" | "back";

declare const native: { emit(json: string): void };

function h(
  type: string,
  props: Record<string, unknown> | null,
  ...children: VNode[]
): VNode {
  return { type, props: props ?? {}, children };
}
const Fragment = "fragment";

function text(value: string): VNode {
  return h("text", null, h("value", { value }, ...[]));
}

function button(label: string, action: Action, primary: boolean): VNode {
  return h("button", { label, action, primary }, text(label));
}

function TabNotice(interstitial: Interstitial, canGoBack: boolean) {
  let busy = false;

  function run(action: Action): VNode {
    native.emit(JSON.stringify({ type: "action", name: action }));
    if (action === "reload") busy = true;
    return render();
  }

  function render(): VNode {
    if (interstitial.kind === "crashed") {
      return h(
        "section",
        {
          className: "tab-interstitial is-crash",
          role: "alert",
          label: "Page crashed",
        },
        h("h1", null, text("This page crashed")),
        h(
          "p",
          null,
          text(`It stopped because ${interstitial.label}.`),
          ...(interstitial.repeated
            ? [
                text(
                  " It kept crashing when it reloaded, so Surffish stopped retrying on its own.",
                ),
              ]
            : []),
        ),
        h("code", null, text(interstitial.reason)),
        h(
          "div",
          { className: "tab-interstitial-actions" },
          button("Reload", "reload", true),
        ),
      );
    }
    if (interstitial.kind === "unresponsive") {
      return h(
        "section",
        {
          className: "tab-interstitial is-hang",
          role: "alertdialog",
          label: "Page not responding",
        },
        h("h1", null, text("Page not responding")),
        h(
          "p",
          null,
          text(
            "This page is busy and isn’t responding. You can wait for it, or stop the page (unsaved changes on it will be lost).",
          ),
        ),
        h(
          "div",
          { className: "tab-interstitial-actions" },
          button("Wait", "wait", false),
          button("Kill page", "kill", true),
        ),
      );
    }
    return h(
      "section",
      {
        className: "tab-interstitial is-https",
        role: "alert",
        label: "Site doesn't support HTTPS",
      },
      h("h1", null, text(`${interstitial.host} doesn’t support HTTPS`)),
      h(
        "p",
        null,
        text(
          interstitial.source === "typed"
            ? "Surffish tried a secure connection first and it failed."
            : "HTTPS-only mode tried a secure connection and it failed.",
        ),
        text(
          " If you continue, the page loads over plain HTTP: anyone on the network path can read or change it.",
        ),
        ...(interstitial.remember !== false
          ? [
              text(
                ` Surffish will remember this exception for ${interstitial.host}.`,
              ),
            ]
          : []),
      ),
      h("code", null, text(interstitial.error)),
      h(
        "div",
        { className: "tab-interstitial-actions" },
        ...(canGoBack ? [button("Go back", "back", false)] : []),
        button("Continue to HTTP", "continue-http", true),
      ),
    );
  }

  return {
    render,
    run,
    snapshot() {
      return { busy, tree: render() };
    },
  };
}

let currentTabNotice = TabNotice(
  { kind: "crashed", label: "test", reason: "initial" },
  false,
);

globalThis.FishTabNotice = {
  reset(input: { interstitial: Interstitial; canGoBack?: boolean }): string {
    currentTabNotice = TabNotice(input.interstitial, input.canGoBack ?? false);
    return currentTabNotice.snapshot();
  },
  run(action: Action): string {
    currentTabNotice.run(action);
    return currentTabNotice.snapshot();
  },
  snapshot(): string {
    return currentTabNotice.snapshot();
  },
};
