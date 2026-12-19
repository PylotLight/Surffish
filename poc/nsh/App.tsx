import {
  cleanup,
  effect,
  keymap,
  mount,
  nativeComponent,
  Scroll,
  signal,
  Text,
  View,
  type InputRef,
  type NativeComponentRef,
  type ViewRef,
} from "nsh";
import { Button, Input, Switch, Tooltip } from "nsh/base";
import { Application, Window } from "nsh/desktop";
import { SshProxy, WebExtensions } from "surffish-nsh-native";

interface Navigation {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

interface Tab extends Navigation {
  id: number;
  // Creation URL and the optional acknowledgment of a WebKit tab request.
  // The prop never changes afterwards; later loads are native commands.
  initial: { url: string; request?: number };
}

const TabWeb = nativeComponent<
  { initial: { url: string; request?: number }; active: boolean },
  {
    navigation: Navigation;
    openTab: { url: string; active: boolean; request: number };
  }
>("surffish.tab", {
  props: ["initial", "active"],
  events: ["navigation", "openTab"],
});

const HOME = "https://example.com";
const BRAMBLE_PATH = "extensions/bramble";
const PANEL_WIDTH = 226;
const INK = "#ecf3fa";
const MUTED = "#a4b5c8";
const ACCENT = "#a1e3da";
const ROW_HOVER = "#e1f0ff1c";
const ROW_SELECTED = "#7ee8d62a";

type Panel = "tabs" | "extensions";

function addressTarget(text: string): string | null {
  const value = text.trim();
  if (!value) return null;
  if (value.toLowerCase() === "about:blank") return "about:blank";
  if (/^(?:https?|file):\/\//i.test(value)) return value;
  // A dotted host (or a local dev host) can include a port, path or query.
  if (
    !/\s/.test(value) &&
    /^(?:[\p{L}\d-]+(?:\.[\p{L}\d-]+)+|localhost)(?=[:/?#]|$)/iu.test(value)
  ) {
    return `https://${value}`;
  }
  // The tab only accepts WebKit page URLs; don't send other schemes to search.
  if (/^[a-z][a-z\d+.-]*:/i.test(value) && !/\s/.test(value)) return null;
  return `https://duckduckgo.com/?q=${encodeURIComponent(value)}`;
}

function FrameTooltip(props: { label: string }) {
  return (
    <Tooltip
      style={{
        maxWidth: 320,
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 6,
        backgroundColor: "#1d3045",
      }}
    >
      <Text style={{ numberOfLines: 1, fontSize: 11, color: INK }}>
        {props.label}
      </Text>
    </Tooltip>
  );
}

function FrameButton(props: {
  label: string;
  glyph: string;
  onPress: () => void;
  selected?: boolean;
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <View
      role="button"
      tooltip={<FrameTooltip label={props.label} />}
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      disabled={props.disabled}
      hoverStyle={{ backgroundColor: ROW_HOVER }}
      focusVisibleStyle={{ backgroundColor: ROW_HOVER }}
      style={{
        width: props.compact ? 24 : 32,
        height: props.compact ? 24 : 32,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 8,
        backgroundColor: props.selected ? ROW_SELECTED : "transparent",
      }}
    >
      <Text
        style={{
          fontSize: props.compact ? 13 : 17,
          color: props.disabled ? "#64768b" : props.selected ? ACCENT : INK,
        }}
      >
        {props.glyph}
      </Text>
    </View>
  );
}

function TabStrip(props: {
  tabs: Tab[];
  activeId: number;
  orientation: "horizontal" | "vertical";
  onSelect: (id: number) => void;
  onClose: (id: number) => void;
}) {
  const horizontal = () => props.orientation === "horizontal";
  return (
    <Scroll horizontal={horizontal()} style={{ flex: 1, minWidth: 0 }}>
      <View
        role="tablist"
        style={{ flexDirection: horizontal() ? "row" : "column", gap: 4 }}
      >
        <Each of={props.tabs} key={(tab) => tab.id}>
          {(tab) => {
            const selected = () => tab().id === props.activeId;
            const title = () =>
              tab().title || tab().url.replace(/^https?:\/\//, "");
            return (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  width: horizontal() ? 178 : undefined,
                  paddingRight: 4,
                  minHeight: 32,
                  backgroundColor: selected() ? ROW_SELECTED : "transparent",
                  borderRadius: 8,
                }}
              >
                <View
                  role="tab"
                  accessibilityLabel={title()}
                  accessibilityState={{ selected: selected() }}
                  tooltip={<FrameTooltip label={tab().url} />}
                  onPress={() => props.onSelect(tab().id)}
                  hoverStyle={{ backgroundColor: ROW_HOVER }}
                  focusVisibleStyle={{ backgroundColor: ROW_HOVER }}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    height: 32,
                    paddingHorizontal: 9,
                    borderRadius: 8,
                  }}
                >
                  <Text
                    style={{ fontSize: 12, color: selected() ? ACCENT : MUTED }}
                  >
                    {tab().loading ? "◌" : "◎"}
                  </Text>
                  <Text
                    style={{
                      flex: 1,
                      minWidth: 0,
                      numberOfLines: 1,
                      fontSize: 12,
                      color: selected() ? INK : MUTED,
                    }}
                  >
                    {title()}
                  </Text>
                </View>
                <FrameButton
                  compact
                  glyph="×"
                  label={`Close ${title()}`}
                  onPress={() => props.onClose(tab().id)}
                />
              </View>
            );
          }}
        </Each>
      </View>
    </Scroll>
  );
}

const proxyInputStyle = {
  backgroundColor: "#0b152b69",
  borderRadius: 6,
  color: INK,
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
    <View style={{ gap: 5, paddingHorizontal: 12, paddingBottom: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text style={{ color: MUTED, fontSize: 12 }}>SSH proxy</Text>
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
            backgroundColor: lan() ? ACCENT : "#45455a",
          }}
          thumbStyle={{
            width: 10,
            height: 10,
            margin: 2,
            borderRadius: 5,
            backgroundColor: INK,
            transform: [{ translateX: lan() ? 10 : 0 }],
          }}
          style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
        >
          <Text style={{ color: MUTED, fontSize: 12 }}>Share on LAN</Text>
        </Switch>
        <Button
          accessibilityLabel={active() ? "Stop SSH proxy" : "Start SSH proxy"}
          onPress={active() ? () => SshProxy.stop() : start}
          disabled={status().phase === "stopping"}
          style={{
            backgroundColor: ROW_SELECTED,
            borderRadius: 6,
            paddingHorizontal: 10,
            paddingVertical: 5,
          }}
        >
          <Text style={{ color: ACCENT, fontSize: 12 }}>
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
            inputError() || status().phase === "failed" ? "#ffaaa0" : MUTED,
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
  let nextTabId = 1;
  const newTab = (url = HOME, request?: number): Tab => ({
    id: nextTabId++,
    initial: { url, request },
    url,
    title: "",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  const first = newTab();
  const tabs = signal<Tab[]>([first]);
  const activeId = signal(first.id);
  const draft = signal<string | null>(null);
  const addressFocused = signal(false);
  const vertical = signal(false);
  const panel = signal<Panel>("tabs");
  const sidebarOpen = signal(false);
  const extensionStatus = signal("Bramble not loaded");
  const brambleState = signal<"unloaded" | "loading" | "loaded">("unloaded");
  const blocking = signal(true);
  const tabRefs = new Map<number, NativeComponentRef>();
  let addressRef: InputRef | undefined;
  let panelRef: ViewRef | undefined;
  let unbindEscape: (() => void) | undefined;

  const activeTab = () => tabs().find((tab) => tab.id === activeId());
  const address = () => draft() ?? activeTab()?.url ?? "";
  const command = (name: string, args?: Record<string, unknown>) =>
    tabRefs.get(activeId())?.command(name, args);
  const updateTab = (id: number, changes: Partial<Navigation>) => {
    tabs.update((current) =>
      current.map((tab) => (tab.id === id ? { ...tab, ...changes } : tab)),
    );
  };

  const cancelAddress = () => {
    draft.set(null);
    addressRef?.blur();
  };
  keymap.bind(
    "mod+l",
    () => {
      addressRef?.focus();
      addressRef?.setSelection(0, address().length);
    },
    { when: "always" },
  );
  cleanup(() => unbindEscape?.());

  const submitAddress = (text: string) => {
    const url = addressTarget(text);
    if (url) {
      updateTab(activeId(), { url });
      command("load", { url });
    }
    cancelAddress();
  };

  const selectTab = (id: number) => {
    activeId.set(id);
    cancelAddress();
  };
  const addTab = (url = HOME, active = true, request?: number) => {
    const tab = newTab(url, request);
    tabs.update((current) => [...current, tab]);
    if (active) selectTab(tab.id);
  };
  const closeTab = (id: number) => {
    const current = tabs();
    const index = current.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    const remaining = current.filter((tab) => tab.id !== id);
    if (remaining.length === 0) remaining.push(newTab());
    tabRefs.delete(id);
    tabs.set(remaining);
    if (activeId() === id) {
      selectTab(remaining[Math.min(index, remaining.length - 1)].id);
    }
  };
  const togglePanel = (next: Panel) => {
    const open = !sidebarOpen() || panel() !== next;
    panelRef?.animateLayout({ duration: 200, type: "easeInEaseOut" });
    panel.set(next);
    sidebarOpen.set(open);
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
    <View
      macos={{ backdrop: { material: "sidebar", blending: "behindWindow" } }}
      style={{ flex: 1, backgroundColor: "#101c2bd8" }}
    >
      <View
        desktop={{ windowDrag: true }}
        style={{
          height: 54,
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 88,
          paddingRight: 8,
          gap: 4,
        }}
      >
        <FrameButton
          glyph="‹"
          label="Back"
          disabled={!activeTab()?.canGoBack}
          onPress={() => command("back")}
        />
        <FrameButton
          glyph="›"
          label="Forward"
          disabled={!activeTab()?.canGoForward}
          onPress={() => command("forward")}
        />
        <FrameButton
          glyph={activeTab()?.loading ? "×" : "⟳"}
          label={activeTab()?.loading ? "Stop loading" : "Reload"}
          onPress={() => command(activeTab()?.loading ? "stop" : "reload")}
        />
        <View
          style={{
            flex: 1,
            minWidth: 0,
            height: 34,
            marginHorizontal: 12,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: addressFocused() ? "#7ee8d68a" : "#e1f0ff21",
            backgroundColor: "#0b152b69",
            paddingHorizontal: 10,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
          }}
        >
          <Text style={{ fontSize: 17, color: MUTED }}>⌕</Text>
          <Input
            ref={(node) => {
              addressRef = node;
            }}
            testID="omnibox"
            accessibilityLabel="Search or enter an address"
            value={address()}
            placeholder="Search or enter an address"
            selectTextOnFocus
            autoCorrect={false}
            submitBehavior="submit"
            onFocus={() => {
              addressFocused.set(true);
              unbindEscape?.();
              unbindEscape = keymap.bind("escape", cancelAddress, {
                when: "always",
                forFocus: true,
              });
            }}
            onBlur={() => {
              addressFocused.set(false);
              draft.set(null);
              unbindEscape?.();
              unbindEscape = undefined;
            }}
            onChange={(event) => draft.set(event.value)}
            onSubmit={(event) => submitAddress(event.text)}
            style={{ flex: 1, minWidth: 0, color: INK, fontSize: 13 }}
          />
          <Text style={{ fontSize: 11, color: MUTED }}>⌘L</Text>
        </View>
        <FrameButton
          glyph={vertical() ? "▤" : "◫"}
          label={vertical() ? "Use horizontal tabs" : "Use vertical tabs"}
          selected={vertical()}
          onPress={() => vertical.set(!vertical())}
        />
      </View>

      <ProxyPanel
        onConnected={() => {
          for (const tab of tabRefs.values()) tab.command("reload");
        }}
      />

      {!vertical() && (
        <View
          testID="horizontal-tabs"
          desktop={{ windowDrag: true }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 9,
            paddingBottom: 8,
          }}
        >
          <TabStrip
            tabs={tabs()}
            activeId={activeId()}
            orientation="horizontal"
            onSelect={selectTab}
            onClose={closeTab}
          />
          <FrameButton glyph="+" label="New tab" onPress={() => addTab()} />
        </View>
      )}

      <View
        style={{
          flex: 1,
          minHeight: 0,
          flexDirection: "row",
          paddingBottom: 8,
          paddingLeft: 8,
        }}
      >
        {vertical() && (
          <View
            testID="vertical-tabs"
            style={{ width: 186, gap: 4, paddingRight: 8 }}
          >
            <View
              style={{
                height: 32,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingLeft: 7,
              }}
            >
              <Text style={{ fontSize: 11, color: MUTED }}>TABS</Text>
              <FrameButton glyph="+" label="New tab" onPress={() => addTab()} />
            </View>
            <TabStrip
              tabs={tabs()}
              activeId={activeId()}
              orientation="vertical"
              onSelect={selectTab}
              onClose={closeTab}
            />
          </View>
        )}

        {/* Chrome layout changes never move this subtree or re-create the WKWebViews. */}
        <View
          style={{
            flex: 1,
            minWidth: 0,
            overflow: "hidden",
            borderRadius: 10,
            backgroundColor: "#fff",
          }}
        >
          <Each of={tabs()} key={(tab) => tab.id}>
            {(tab) => (
              <TabWeb
                ref={(node) => {
                  tabRefs.set(tab().id, node);
                }}
                testID={`page-${tab().id}`}
                initial={tab().initial}
                active={tab().id === activeId()}
                onOpenTab={(event) =>
                  addTab(event.url, event.active, event.request)
                }
                onNavigation={(navigation) => updateTab(tab().id, navigation)}
                style={{
                  flex: 1,
                  display: tab().id === activeId() ? "flex" : "none",
                }}
              />
            )}
          </Each>
        </View>

        <View
          ref={(node) => {
            panelRef = node;
          }}
          testID="sidebar-panel"
          accessibilityElementsHidden={!sidebarOpen()}
          disabled={!sidebarOpen()}
          style={{
            width: sidebarOpen() ? PANEL_WIDTH + 8 : 0,
            overflow: "hidden",
            pointerEvents: sidebarOpen() ? "auto" : "none",
          }}
        >
          <View
            style={{
              flex: 1,
              width: PANEL_WIDTH,
              marginLeft: 8,
              padding: 10,
              gap: 10,
              borderRadius: 10,
              backgroundColor: "#c0dcff10",
            }}
          >
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <Text style={{ fontSize: 14, fontWeight: "600", color: INK }}>
                {panel() === "tabs" ? "Open tabs" : "Extensions"}
              </Text>
              <FrameButton
                compact
                glyph="×"
                label="Close sidebar"
                onPress={() => togglePanel(panel())}
              />
            </View>
            {panel() === "tabs" ? (
              <TabStrip
                tabs={tabs()}
                activeId={activeId()}
                orientation="vertical"
                onSelect={selectTab}
                onClose={closeTab}
              />
            ) : (
              <View
                style={{
                  gap: 8,
                  padding: 10,
                  borderRadius: 8,
                  backgroundColor: "#0b152b69",
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: "600", color: INK }}>
                  Bramble
                </Text>
                <Text
                  accessibilityLiveRegion="polite"
                  style={{ fontSize: 12, color: MUTED }}
                >
                  {extensionStatus()}
                </Text>
                <View
                  role="button"
                  accessibilityLabel={
                    brambleState() === "loaded" ? "Bramble" : "Load Bramble"
                  }
                  onPress={loadBramble}
                  disabled={brambleState() === "loading"}
                  hoverStyle={{ backgroundColor: ROW_HOVER }}
                  focusVisibleStyle={{ backgroundColor: ROW_HOVER }}
                  style={{
                    alignSelf: "flex-start",
                    paddingHorizontal: 8,
                    paddingVertical: 6,
                    borderRadius: 6,
                    backgroundColor: ROW_SELECTED,
                  }}
                >
                  <Text style={{ fontSize: 12, color: ACCENT }}>
                    {brambleState() === "loaded" ? "Bramble" : "Load Bramble"}
                  </Text>
                </View>
                <View
                  role="button"
                  accessibilityLabel={
                    blocking() ? "Ad block: On" : "Ad block: Off"
                  }
                  onPress={() => {
                    const enabled = !blocking();
                    command("setBlocking", { enabled });
                    blocking.set(enabled);
                  }}
                  hoverStyle={{ backgroundColor: ROW_HOVER }}
                  focusVisibleStyle={{ backgroundColor: ROW_HOVER }}
                  style={{
                    alignSelf: "flex-start",
                    paddingHorizontal: 8,
                    paddingVertical: 6,
                    borderRadius: 6,
                    backgroundColor: ROW_SELECTED,
                  }}
                >
                  <Text style={{ fontSize: 12, color: ACCENT }}>
                    {blocking() ? "Ad block: On" : "Ad block: Off"}
                  </Text>
                </View>
              </View>
            )}
          </View>
        </View>
        <View
          style={{ width: 48, paddingTop: 1, alignItems: "center", gap: 5 }}
        >
          <FrameButton
            glyph="☰"
            label="Toggle open tabs sidebar"
            selected={sidebarOpen() && panel() === "tabs"}
            onPress={() => togglePanel("tabs")}
          />
          <FrameButton
            glyph="◇"
            label="Toggle extensions sidebar"
            selected={sidebarOpen() && panel() === "extensions"}
            onPress={() => togglePanel("extensions")}
          />
        </View>
      </View>
    </View>
  );
}

mount(() => (
  <Window
    id="main"
    title="Surffish NSH"
    titleBar={{ style: "hidden", height: 54, controls: "system" }}
    backdrop="sidebar"
    defaultSize={{ width: 1100, height: 760 }}
    minSize={{ width: 710, height: 420 }}
  >
    <App />
  </Window>
));
