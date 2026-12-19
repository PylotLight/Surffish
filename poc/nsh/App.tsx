// Surffish NSH — the PoC's minimal frame: a tab strip, an omnibox and one
// WKWebView per tab (the Rust `surffish.tab` component, with the shared
// WKWebExtensionController and starter ad-block rules behind it).
import {
  effect,
  mount,
  signal,
  Text,
  View,
  nativeComponent,
  type NativeComponentRef,
} from "nsh";
import { Button, Input, Switch } from "nsh/base";
import { Application, Window } from "nsh/desktop";
import { SshProxy, WebExtensions } from "surffish-nsh-native";

/** One tab: a WKWebView with the app's extension controller + ad-block rules. */
const TabWeb = nativeComponent<
  { url: string },
  {
    navigation: {
      url: string;
      title: string;
      loading: boolean;
      canGoBack: boolean;
      canGoForward: boolean;
    };
  }
>("surffish.tab", { props: ["url"], events: ["navigation"] });

interface Tab {
  id: number;
  /** What the component loads: its creation URL (a prop, sent once). */
  url: string;
  /** The page it is on now (navigation events). */
  liveUrl: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

const HOME = "https://example.com";
/** The PoC runs from the app's directory; get-bramble.sh stages Bramble there. */
const BRAMBLE_PATH = "extensions/bramble";

let nextTabId = 1;

function newTab(url: string): Tab {
  return {
    id: nextTabId++,
    url,
    liveUrl: url,
    title: "",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  };
}

const proxyInputStyle = {
  backgroundColor: "#17171f",
  borderRadius: 6,
  color: "#e8e8ee",
  fontSize: 13,
  paddingHorizontal: 8,
  paddingVertical: 5,
};

function ProxyPanel(props: { onConnected: () => void }) {
  const target = signal(SshProxy.defaultTarget());
  const port = signal("1080");
  const lan = signal(false);
  const status = signal(SshProxy.status());
  const inputError = signal("");
  const active = () => !["stopped", "failed"].includes(status().phase);

  effect(() =>
    SshProxy.onStatus((next) => {
      status.set(next);
      if (next.phase === "connected") props.onConnected();
    }),
  );
  effect(() => Application.on("quit", () => SshProxy.stop()));

  const start = () => {
    inputError.set("");
    try {
      SshProxy.start(target(), port(), lan());
      status.set(SshProxy.status());
    } catch (error) {
      inputError.set(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <View
      style={{
        backgroundColor: "#23232e",
        gap: 5,
        paddingVertical: 6,
        paddingHorizontal: 12,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text style={{ color: "#d5d5df", fontSize: 12 }}>SSH proxy</Text>
        <Input
          value={target()}
          onChange={(event) => target.set(event.value)}
          readonly={active()}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="SSH target"
          placeholder="SSH alias or user@host"
          style={{ ...proxyInputStyle, width: 185 }}
        />
        <Input
          value={port()}
          onChange={(event) => port.set(event.value)}
          readonly={active()}
          accessibilityLabel="SOCKS port"
          placeholder="Port"
          style={{ ...proxyInputStyle, width: 52 }}
        />
        <Switch
          checked={lan()}
          disabled={active()}
          onChange={(event) => lan.set(event.checked)}
          trackStyle={{
            width: 24,
            height: 14,
            borderRadius: 7,
            backgroundColor: lan() ? "#386db1" : "#45455a",
          }}
          thumbStyle={{
            width: 10,
            height: 10,
            margin: 2,
            borderRadius: 5,
            backgroundColor: "#e8e8ee",
            transform: [{ translateX: lan() ? 10 : 0 }],
          }}
          style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
        >
          <Text style={{ color: "#d5d5df", fontSize: 12 }}>Share on LAN</Text>
        </Switch>
        <Button
          accessibilityLabel={active() ? "Stop SSH proxy" : "Start SSH proxy"}
          onPress={active() ? () => SshProxy.stop() : start}
          disabled={status().phase === "stopping"}
          style={{
            backgroundColor: "#33334a",
            borderRadius: 6,
            paddingHorizontal: 10,
            paddingVertical: 5,
          }}
        >
          <Text style={{ color: "#e8e8ee", fontSize: 12 }}>
            {active() ? "Stop" : "Start"}
          </Text>
        </Button>
        {lan() && (
          <Text style={{ color: "#e0b369", fontSize: 11 }}>
            LAN clients can connect without authentication
          </Text>
        )}
      </View>
      <Text
        style={{
          fontSize: 11,
          color:
            inputError() || status().phase === "failed" ? "#ffaaa0" : "#bbbbc8",
        }}
      >
        {inputError() ||
          [status().message || "SSH proxy stopped", status().endpoint]
            .filter(Boolean)
            .join(" · ")}
      </Text>
    </View>
  );
}

function App() {
  const first = newTab(HOME);
  const tabs = signal<Tab[]>([first]);
  const activeId = signal(first.id);
  const omnibox = signal(HOME);
  const extensionStatus = signal("Bramble not loaded");
  const tabRefs = new Map<number, NativeComponentRef>();

  const activeTab = (): Tab | undefined =>
    tabs().find((tab) => tab.id === activeId());

  const command = (name: string, args?: Record<string, unknown>) => {
    tabRefs.get(activeId())?.command(name, args);
  };

  const navigate = (url: string) => command("load", { url });

  const addTab = () => {
    const tab = newTab(HOME);
    tabs.update((current) => [...current, tab]);
    activeId.set(tab.id);
    omnibox.set(tab.url);
  };

  const closeTab = (id: number) => {
    const remaining = tabs().filter((tab) => tab.id !== id);
    tabRefs.delete(id);
    if (remaining.length === 0) {
      const tab = newTab(HOME);
      tabs.set([tab]);
      activeId.set(tab.id);
      omnibox.set(tab.url);
      return;
    }
    tabs.set(remaining);
    if (activeId() === id) {
      const next = remaining[remaining.length - 1];
      activeId.set(next.id);
      omnibox.set(next.url);
    }
  };

  const loadBramble = async () => {
    extensionStatus.set("Loading Bramble…");
    try {
      const result = JSON.parse(await WebExtensions.load(BRAMBLE_PATH)) as {
        name?: string;
        version?: string;
      };
      extensionStatus.set(
        `${result.name ?? "Bramble"} ${result.version ?? ""}`.trim() +
          " loaded",
      );
    } catch (error) {
      extensionStatus.set(String(error));
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: "#17171f" }}>
      {/* Toolbar: navigation + the omnibox. */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingVertical: 8,
          paddingHorizontal: 12,
          backgroundColor: "#23232e",
        }}
      >
        <Text
          onPress={() => command("back")}
          style={{
            fontSize: 17,
            color: activeTab()?.canGoBack ? "#e8e8ee" : "#55555f",
          }}
        >
          ‹
        </Text>
        <Text
          onPress={() => command("forward")}
          style={{
            fontSize: 17,
            color: activeTab()?.canGoForward ? "#e8e8ee" : "#55555f",
          }}
        >
          ›
        </Text>
        <Text
          onPress={() => command("reload")}
          style={{ fontSize: 15, color: "#e8e8ee" }}
        >
          ⟳
        </Text>
        <View
          style={{
            flex: 1,
            backgroundColor: "#17171f",
            borderRadius: 8,
            paddingHorizontal: 10,
          }}
        >
          <Input
            value={omnibox()}
            onChange={(event) => omnibox.set(event.value)}
            onSubmit={(event) => navigate(event.text)}
            placeholder="Address"
            accessibilityLabel="Address"
            style={{ color: "#e8e8ee", fontSize: 13, paddingVertical: 6 }}
          />
        </View>
      </View>

      <ProxyPanel
        onConnected={() => {
          for (const tab of tabRefs.values()) tab.command("reload");
        }}
      />

      {/* Tab strip + the extension proof. */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingVertical: 6,
          paddingHorizontal: 10,
          backgroundColor: "#1d1d26",
        }}
      >
        <Each of={tabs()} key={(tab) => tab.id}>
          {(tab) => (
            <View
              onPress={() => {
                activeId.set(tab().id);
                omnibox.set(tab().liveUrl);
              }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                maxWidth: 180,
                paddingVertical: 4,
                paddingHorizontal: 10,
                borderRadius: 6,
                backgroundColor:
                  tab().id === activeId() ? "#33334a" : "transparent",
              }}
            >
              <Text
                style={{ numberOfLines: 1, fontSize: 12, color: "#d5d5df" }}
              >
                {tab().title || tab().liveUrl}
              </Text>
              <Text
                onPress={() => closeTab(tab().id)}
                style={{ fontSize: 11, color: "#8a8a96" }}
              >
                ✕
              </Text>
            </View>
          )}
        </Each>
        <Text
          onPress={addTab}
          style={{ fontSize: 15, color: "#d5d5df", paddingHorizontal: 6 }}
        >
          +
        </Text>
        <Text
          onPress={loadBramble}
          style={{ fontSize: 12, color: "#8ab4f8", paddingHorizontal: 6 }}
        >
          Load Bramble
        </Text>
        <Text style={{ numberOfLines: 1, fontSize: 11, color: "#77777f" }}>
          {extensionStatus()}
        </Text>
      </View>

      {/* Pages: every tab stays mounted; hidden ones keep their state
          (`display: none` keeps the view in the tree). */}
      <View style={{ flex: 1 }}>
        <Each of={tabs()} key={(tab) => tab.id}>
          {(tab) => (
            <TabWeb
              ref={(node) => {
                tabRefs.set(tab().id, node);
              }}
              url={tab().url}
              onNavigation={(navigation) => {
                tabs.update((current) =>
                  current.map((entry) =>
                    entry.id === tab().id ? { ...entry, ...navigation } : entry,
                  ),
                );
                if (tab().id === activeId()) omnibox.set(navigation.url);
              }}
              style={{
                flex: 1,
                display: tab().id === activeId() ? "flex" : "none",
              }}
            />
          )}
        </Each>
      </View>
    </View>
  );
}

mount(() => (
  <Window
    id="main"
    title="Surffish NSH — SSH Proxy"
    defaultSize={{ width: 1100, height: 760 }}
  >
    <App />
  </Window>
));
