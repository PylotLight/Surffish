// Surffish NSH — the PoC's minimal frame: a tab strip, an omnibox and one
// WKWebView per tab (the Rust `surffish.tab` component, with the shared
// WKWebExtensionController and ad-block rules behind it).
import {
  mount,
  signal,
  Text,
  View,
  nativeComponent,
  type NativeComponentRef,
} from "nsh";
import { Input } from "nsh/base";
import { Window } from "nsh/desktop";
import { WebExtensions } from "surffish-nsh-native";

/** One tab: a WKWebView with the app's extension controller + ad-block rules. */
const TabWeb = nativeComponent<
  { initial: { url: string; request?: number }; active: boolean },
  {
    navigation: {
      url: string;
      title: string;
      loading: boolean;
      canGoBack: boolean;
      canGoForward: boolean;
    };
    openTab: { url: string; active: boolean; request: number };
  }
>("surffish.tab", {
  props: ["initial", "active"],
  events: ["navigation", "openTab"],
});

interface Tab {
  id: number;
  /** Creation URL and optional acknowledgment for a WebKit tab request. */
  initial: { url: string; request?: number };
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

function newTab(url: string, request?: number): Tab {
  return {
    id: nextTabId++,
    initial: { url, request },
    liveUrl: url,
    title: "",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  };
}

function App() {
  const first = newTab(HOME);
  const tabs = signal<Tab[]>([first]);
  const activeId = signal(first.id);
  const omnibox = signal(HOME);
  const extensionStatus = signal("Bramble not loaded");
  const brambleState = signal<"unloaded" | "loading" | "loaded">("unloaded");
  const blocking = signal(true);
  const tabRefs = new Map<number, NativeComponentRef>();

  const activeTab = (): Tab | undefined =>
    tabs().find((tab) => tab.id === activeId());

  const command = (name: string, args?: Record<string, unknown>) => {
    tabRefs.get(activeId())?.command(name, args);
  };

  const navigate = (url: string) => command("load", { url });

  const addTab = (url = HOME, active = true, request?: number) => {
    const tab = newTab(url, request);
    tabs.update((current) => [...current, tab]);
    if (active) {
      activeId.set(tab.id);
      omnibox.set(url);
    }
  };

  const closeTab = (id: number) => {
    const remaining = tabs().filter((tab) => tab.id !== id);
    tabRefs.delete(id);
    if (remaining.length === 0) {
      const tab = newTab(HOME);
      tabs.set([tab]);
      activeId.set(tab.id);
      omnibox.set(tab.liveUrl);
      return;
    }
    tabs.set(remaining);
    if (activeId() === id) {
      const next = remaining[remaining.length - 1];
      activeId.set(next.id);
      omnibox.set(next.liveUrl);
    }
  };

  const loadBramble = async () => {
    if (brambleState() === "loaded") {
      command("bramble");
      return;
    }
    if (brambleState() === "loading") return;
    brambleState.set("loading");
    extensionStatus.set("Loading Bramble…");
    try {
      const result = JSON.parse(await WebExtensions.load(BRAMBLE_PATH)) as {
        name?: string;
        version?: string;
        permissions?: string[];
        hosts?: string[];
      };
      extensionStatus.set(
        `${result.name ?? "Bramble"} ${result.version ?? ""}`.trim() +
          ` loaded · permissions: ${result.permissions?.join(", ") || "none"} · sites: ${result.hosts?.join(", ") || "none"}`,
      );
      brambleState.set("loaded");
    } catch (error) {
      brambleState.set("unloaded");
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
            style={{ color: "#e8e8ee", fontSize: 13, paddingVertical: 6 }}
          />
        </View>
        <Text
          onPress={loadBramble}
          style={{ fontSize: 12, color: "#8ab4f8", paddingHorizontal: 6 }}
        >
          {brambleState() === "loaded" ? "Bramble" : "Load Bramble"}
        </Text>
        <Text
          onPress={() => {
            const enabled = !blocking();
            command("setBlocking", { enabled });
            blocking.set(enabled);
          }}
          style={{ fontSize: 12, color: "#8ab4f8", paddingHorizontal: 6 }}
        >
          {blocking() ? "Ad block: On" : "Ad block: Off"}
        </Text>
      </View>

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
          onPress={() => addTab()}
          style={{ fontSize: 15, color: "#d5d5df", paddingHorizontal: 6 }}
        >
          +
        </Text>
      </View>
      <Text style={{ fontSize: 11, color: "#a0a0aa", paddingHorizontal: 12 }}>
        {extensionStatus()}
      </Text>

      {/* Pages: every tab stays mounted; hidden ones keep their state
          (`display: none` keeps the view in the tree). */}
      <View style={{ flex: 1 }}>
        <Each of={tabs()} key={(tab) => tab.id}>
          {(tab) => (
            <TabWeb
              ref={(node) => {
                tabRefs.set(tab().id, node);
              }}
              initial={tab().initial}
              active={tab().id === activeId()}
              onOpenTab={(event) =>
                addTab(event.url, event.active, event.request)
              }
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
    title="Surffish NSH — Extensions"
    defaultSize={{ width: 1100, height: 760 }}
  >
    <App />
  </Window>
));
