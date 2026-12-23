import { Image, Scroll, signal, Text, View, type ViewRef } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Switch, Tooltip } from "nsh/base";
import { Menu } from "nsh/desktop";
import {
  openGroupRename,
  savedChoicesForHost,
  shiftToolbarButton,
  toggleToolbarButtonHidden,
} from "./helpers";
import { SymbolIcon } from "./native";
import {
  bookmarks,
  mutedTabs,
  swipeHint,
  tabGroups,
  tabVolumes,
} from "./state";
import { brambleIcon, glassSurface, pal } from "./theme";
import type {
  ExtensionInfo,
  ShelfPanel,
  SiteRoute,
  StripRow,
  Tab,
  TabGroup,
  ToolbarButtonId,
  ToolbarLayoutState,
} from "./types";
import {
  BRAMBLE_ID,
  SHELF_SEGMENT_ICONS,
  SHELF_SEGMENT_LABELS,
  TAB_GROUP_COLORS,
  TOOLBAR_BUTTONS,
  TOOLBAR_BUTTON_SIZE,
  cleanLinkUrl,
  describeSiteData,
  groupLabel,
  hostInitial,
  orderedTabsOf,
} from "./util";

export function FrameTooltip(props: { label: string }) {
  return (
    <Tooltip
      style={{
        maxWidth: 320,
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 6,
        backgroundColor: pal().field,
      }}
    >
      <Text style={{ numberOfLines: 1, fontSize: 11, color: pal().ink }}>
        {props.label}
      </Text>
    </Tooltip>
  );
}

export function FrameButton(props: {
  buttonRef?: (node: ViewRef) => void;
  label: string;
  glyph: string;
  /** An SF Symbol name; when set it is drawn instead of the glyph. */
  icon?: string;
  onPress: () => void;
  selected?: boolean;
  disabled?: boolean;
  compact?: boolean;
  /** Explicit square size (overrides compact); the toolbar animates it
   *  between the slim and expanded sizes. */
  size?: number;
  quiet?: boolean;
  testID?: string;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onContextMenu?: (event: { pagePosition: { x: number; y: number } }) => void;
  dragValue?: unknown;
  onDrop?: (event: { value: unknown }) => void;
}) {
  return (
    <View
      ref={props.buttonRef}
      role="button"
      testID={props.testID}
      tooltip={<FrameTooltip label={props.label} />}
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.selected }}
      dragValue={props.dragValue}
      onDrop={props.onDrop}
      onPress={props.onPress}
      onMouseEnter={props.onMouseEnter}
      onMouseLeave={props.onMouseLeave}
      onContextMenu={props.onContextMenu}
      disabled={props.disabled}
      hoverStyle={{ backgroundColor: pal().rowHover }}
      focusVisibleStyle={{ backgroundColor: pal().rowHover }}
      style={{
        width: props.size ?? (props.compact ? TOOLBAR_BUTTON_SIZE : 30),
        height: props.size ?? (props.compact ? TOOLBAR_BUTTON_SIZE : 30),
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 8,
        backgroundColor: props.selected
          ? props.quiet
            ? pal().chromeSelection
            : pal().rowSelected
          : "transparent",
        transitionProperty: "colors",
        transitionDuration: 120,
      }}
    >
      {props.icon ? (
        <SymbolIcon
          name={props.icon}
          size={
            props.size ? Math.floor(props.size * 0.55) : props.compact ? 13 : 16
          }
          color={
            props.disabled
              ? pal().muted
              : props.selected
                ? pal().accent
                : props.quiet
                  ? pal().muted
                  : pal().ink
          }
          weight="medium"
          style={{
            width: props.size
              ? Math.floor(props.size * 0.55)
              : props.compact
                ? 13
                : 16,
            height: props.size
              ? Math.floor(props.size * 0.55)
              : props.compact
                ? 13
                : 16,
            // Decorative: the press belongs to the button around it, and
            // a native component's view would otherwise take the click on
            // its own rectangle (the icon sits at the button's centre).
            pointerEvents: "none",
          }}
        />
      ) : (
        <Text
          style={{
            fontSize: props.size
              ? Math.floor(props.size * 0.55)
              : props.compact
                ? 13
                : 16,
            color: props.disabled
              ? pal().muted
              : props.selected
                ? pal().accent
                : props.quiet
                  ? pal().muted
                  : pal().ink,
          }}
        >
          {props.glyph}
        </Text>
      )}
    </View>
  );
}

/** One loaded extension's toolbar button: its action icon (a PNG data
 *  URI from WebKit) or the puzzle fallback. A press runs the action for
 *  the active tab; right-click manages it. */
export function ExtensionButton(props: {
  buttonRef: (node: ViewRef) => void;
  info: ExtensionInfo;
  hasUpdate?: boolean;
  onPress: () => void;
  onContextMenu: (event: { pagePosition: { x: number; y: number } }) => void;
}) {
  return (
    <View
      ref={props.buttonRef}
      role="button"
      testID={`toolbar-extension-${props.info.identifier}`}
      tooltip={<FrameTooltip label={props.info.name} />}
      accessibilityLabel={
        props.hasUpdate
          ? `${props.info.name}, update available`
          : props.info.name
      }
      onPress={props.onPress}
      onContextMenu={props.onContextMenu}
      hitSlop={4}
      hoverStyle={{ backgroundColor: pal().rowHover }}
      focusVisibleStyle={{ backgroundColor: pal().rowHover }}
      style={{
        position: "relative",
        width: 30,
        height: 30,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 8,
        backgroundColor: "transparent",
        transitionProperty: "colors",
        transitionDuration: 120,
      }}
    >
      {props.info.identifier === BRAMBLE_ID ||
      props.info.name.toLowerCase().includes("bramble") ? (
        <Image
          testID={`toolbar-extension-icon-${props.info.identifier}`}
          src={brambleIcon()}
          style={{ width: 20, height: 20, pointerEvents: "none" }}
        />
      ) : props.info.icon ? (
        <View
          style={{
            width: 22,
            height: 22,
            borderRadius: 6,
            backgroundColor: "rgba(255,255,255,0.92)",
            borderWidth: 1,
            borderColor: "rgba(255,255,255,0.35)",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
          }}
        >
          <Image
            testID={`toolbar-extension-icon-${props.info.identifier}`}
            src={props.info.icon}
            style={{ width: 18, height: 18, pointerEvents: "none" }}
          />
        </View>
      ) : (
        <Text style={{ fontSize: 15, fontWeight: "600", color: pal().ink }}>
          {props.info.name.slice(0, 1).toUpperCase()}
        </Text>
      )}
    </View>
  );
}

export function TabMark(props: {
  tab: Pick<Tab, "url"> & Partial<Tab>;
  selected: boolean;
}) {
  return (
    <View
      style={{
        position: "relative",
        width: 20,
        height: 20,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {props.tab.page === "settings" ? (
        <SymbolIcon
          name="gearshape"
          size={16}
          color={pal().muted}
          style={{ width: 16, height: 16, pointerEvents: "none" }}
        />
      ) : props.tab.page === "newtab" ? (
        <SymbolIcon
          name="globe"
          size={16}
          style={{ width: 17, height: 17, pointerEvents: "none" }}
          color={props.selected ? pal().accent : pal().muted}
        />
      ) : props.tab.favicon?.startsWith("data:image/png;base64,") ? (
        <Image
          testID={`tab-favicon-${props.tab.id}`}
          src={props.tab.favicon}
          fadeDuration={120}
          style={{
            position: "absolute",
            left: 2,
            top: 2,
            width: 16,
            height: 16,
          }}
        />
      ) : (
        <Text
          style={{
            fontSize: 11,
            fontWeight: "700",
            color: props.selected ? pal().ink : pal().muted,
          }}
        >
          {hostInitial(props.tab.url)}
        </Text>
      )}
      {props.tab.loading ||
      props.tab.audio ||
      props.tab.private ||
      props.tab.screenShare ? (
        <Text
          testID={`tab-badge-${props.tab.id}`}
          style={{
            position: "absolute",
            right: -3,
            bottom: -3,
            fontSize: 9,
            color: pal().accent,
            backgroundColor: pal().field,
          }}
        >
          {props.tab.loading
            ? "◌"
            : props.tab.screenShare
              ? "⧉"
              : props.tab.audio
                ? "♪"
                : "○"}
        </Text>
      ) : null}
    </View>
  );
}

export function TabStrip(props: {
  tabsOf: () => Tab[];
  activeIdOf: () => number;
  selectedIdsOf: () => number[];
  orientation: "horizontal" | "vertical";
  onSelect: (
    id: number,
    event?: { modifiers: { platform: boolean; shift: boolean } },
  ) => void;
  onClose: (id: number) => void;
  onDropTab: (draggedId: number, targetId: number) => void;
  onGroupColor: (tabId: number, color: string | null) => void;
  onGroupColorAll: (groupId: string, color: string | null) => void;
  onToggleGroupCollapsed: (groupId: string) => void;
  onSplitWith: (tabId: number) => void;
  onPopOut: (tabId: number) => void;
  onSetVolume: (tabId: number, volume: number) => void;
  onToggleMute: (tabId: number) => void;
  onDuplicate: (tabId: number) => void;
  onPin: (tabId: number) => void;
  onReload: (tabId: number) => void;
  onBookmark: (tabId: number) => void;
  onCopyUrl: (tabId: number) => void;
  onCloseOthers: (tabId: number) => void;
  onArchive: (tabId: number) => void;
}) {
  const horizontal = () => props.orientation === "horizontal";
  // Pinned tabs cluster at the start; within each group the insertion
  // order is kept. Called inside the JSX so each read becomes a binding.
  const ordered = (): Tab[] => orderedTabsOf(props.tabsOf());
  // Group headers lead each contiguous run; a collapsed group's members
  // stay hidden until the header is pressed or a member is selected.
  const rows = (): StripRow[] => {
    const list = ordered();
    const groups = tabGroups();
    const out: StripRow[] = [];
    const emitted = new Set<string>();
    let hidden = false;
    // The pinned cluster ends at the first unpinned tab: a hairline
    // between them, as the browser's own strips draw.
    let sawPinned = false;
    let dividerDrawn = false;
    for (const tab of list) {
      const place = (row: StripRow) => {
        if (
          row.kind === "tab" &&
          !row.tab.pinned &&
          sawPinned &&
          !dividerDrawn
        ) {
          out.push({ kind: "divider" });
          dividerDrawn = true;
        }
        if (row.kind === "tab" && row.tab.pinned) sawPinned = true;
        out.push(row);
      };
      if (tab.groupId && groups[tab.groupId]) {
        if (!emitted.has(tab.groupId)) {
          emitted.add(tab.groupId);
          place({
            kind: "header",
            groupId: tab.groupId,
            count: list.filter((entry) => entry.groupId === tab.groupId).length,
          });
          hidden = groups[tab.groupId].collapsed;
        }
        if (!hidden) place({ kind: "tab", tab });
      } else {
        hidden = false;
        place({ kind: "tab", tab });
      }
    }
    return out;
  };
  return (
    // The strip's empty space is a window-drag region; rows keep their presses
    // (the runtime's drag walk stops at a pressable view before
    // consulting ancestors, and at the scroll's own touch handling
    // before the strip wrapper — so the flag goes on the scroll itself).
    <Scroll
      horizontal={horizontal()}
      desktop={{ windowDrag: true }}
      style={{ flex: 1, minWidth: 0, minHeight: 0 }}
    >
      <View
        role="tablist"
        style={{ flexDirection: horizontal() ? "row" : "column", gap: 2 }}
      >
        {/* Each attribute calls the row accessor again: NSH binds at
            JSX-expression granularity, so a captured value goes stale. */}
        <Each
          of={rows()}
          key={(row) =>
            row.kind === "header"
              ? `group:${row.groupId}`
              : row.kind === "divider"
                ? "pinned-divider"
                : row.tab.id
          }
        >
          {(row) =>
            row().kind === "header" ? (
              <GroupHeader
                groupId={
                  (row() as Extract<StripRow, { kind: "header" }>).groupId
                }
                count={(row() as Extract<StripRow, { kind: "header" }>).count}
                onToggle={() =>
                  props.onToggleGroupCollapsed(
                    (row() as Extract<StripRow, { kind: "header" }>).groupId,
                  )
                }
                onColor={(color) =>
                  props.onGroupColorAll(
                    (row() as Extract<StripRow, { kind: "header" }>).groupId,
                    color,
                  )
                }
              />
            ) : row().kind === "divider" ? (
              <View
                testID="tab-strip-pinned-divider"
                style={
                  horizontal()
                    ? {
                        width: 1,
                        height: 22,
                        alignSelf: "center",
                        marginHorizontal: 2,
                        backgroundColor: pal().hairline,
                      }
                    : {
                        height: 1,
                        marginVertical: 3,
                        marginHorizontal: 8,
                        backgroundColor: pal().hairline,
                      }
                }
              />
            ) : (
              <TabRow
                tab={(row() as Extract<StripRow, { kind: "tab" }>).tab}
                selected={
                  (row() as Extract<StripRow, { kind: "tab" }>).tab.id ===
                  props.activeIdOf()
                }
                multiSelected={props
                  .selectedIdsOf()
                  .includes(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )}
                horizontal={horizontal()}
                onSelect={(event) =>
                  props.onSelect(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                    event,
                  )
                }
                onClose={() =>
                  props.onClose(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onDropTab={(draggedId) =>
                  props.onDropTab(
                    draggedId,
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onGroupColor={(color) =>
                  props.onGroupColor(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                    color,
                  )
                }
                onSplitWith={() =>
                  props.onSplitWith(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onPopOut={() =>
                  props.onPopOut(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onSetVolume={(volume) =>
                  props.onSetVolume(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                    volume,
                  )
                }
                onToggleMute={() =>
                  props.onToggleMute(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onDuplicate={() =>
                  props.onDuplicate(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onPin={() =>
                  props.onPin(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onReload={() =>
                  props.onReload(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onBookmark={() =>
                  props.onBookmark(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onCopyUrl={() =>
                  props.onCopyUrl(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onCloseOthers={() =>
                  props.onCloseOthers(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
                onArchive={() =>
                  props.onArchive(
                    (row() as Extract<StripRow, { kind: "tab" }>).tab.id,
                  )
                }
              />
            )
          }
        </Each>
      </View>
    </Scroll>
  );
}

/** A tab group's header row: colour dot, label, count, collapse chevron.
 *  Press toggles collapse; right-click recolours or ungroups. */
function GroupHeader(props: {
  groupId: string;
  count: number;
  onToggle: () => void;
  onColor: (color: string | null) => void;
}) {
  const group = (): TabGroup | undefined => tabGroups()[props.groupId];
  return (
    <View
      role="button"
      testID={`tab-group-${props.groupId}`}
      accessibilityLabel={`Group ${group() ? groupLabel(group()!) : ""} (${props.count} tabs)`}
      onPress={props.onToggle}
      onContextMenu={(event) =>
        void Menu.popup(
          [
            {
              label: "Rename group…",
              onSelect: () => openGroupRename(props.groupId),
            },
            { type: "separator" },
            {
              label: "Colour",
              submenu: TAB_GROUP_COLORS.map((entry) => ({
                label:
                  entry.color === group()?.color
                    ? `${entry.name} ✓`
                    : entry.name,
                onSelect: () => props.onColor(entry.color),
              })),
            },
            { type: "separator" },
            {
              label: "Ungroup",
              onSelect: () => props.onColor(null),
            },
          ],
          event.pagePosition,
        )
      }
      hoverStyle={{ backgroundColor: pal().rowHover }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        height: 28,
        paddingHorizontal: 9,
        borderRadius: 8,
      }}
    >
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: group()?.color ?? pal().muted,
        }}
      />
      <Text
        style={{
          flex: 1,
          numberOfLines: 1,
          fontSize: 12,
          fontWeight: "600",
          color: pal().ink,
        }}
      >
        {group() ? groupLabel(group()!) : "Group"}
      </Text>
      <Text style={{ fontSize: 11, color: pal().muted }}>{props.count}</Text>
      <Text style={{ fontSize: 10, color: pal().muted }}>
        {group()?.collapsed ? "▸" : "▾"}
      </Text>
    </View>
  );
}

function TabRow(props: {
  tab: Tab;
  selected: boolean;
  multiSelected: boolean;
  horizontal: boolean;
  onSelect: (event?: {
    modifiers: { platform: boolean; shift: boolean };
  }) => void;
  onClose: () => void;
  onDropTab: (draggedId: number) => void;
  onGroupColor: (color: string | null) => void;
  onSplitWith: () => void;
  onPopOut: () => void;
  onSetVolume: (volume: number) => void;
  onToggleMute: () => void;
  onDuplicate: () => void;
  onPin: () => void;
  onReload: () => void;
  onBookmark: () => void;
  onCopyUrl: () => void;
  onCloseOthers: () => void;
  onArchive: () => void;
}) {
  const hovered = signal(false);
  const title = () =>
    props.tab.title || props.tab.url.replace(/^https?:\/\//, "") || "New tab";
  return (
    <View
      dragValue={props.tab.id}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onDrop={(event) => {
        if (typeof event.value === "number") props.onDropTab(event.value);
      }}
      // Grouped like the browser's own tab menus: navigation actions,
      // then pin/bookmark, then the Group and Volume submenus, then
      // window/archive actions, then the close pair — separators between
      // the groups instead of one flat list of everything.
      onContextMenu={(event) =>
        void Menu.popup(
          [
            {
              label: "Open",
              onSelect: () => props.onSelect(),
            },
            {
              label: "Reload",
              onSelect: () => props.onReload(),
            },
            {
              label: "Duplicate",
              onSelect: () => props.onDuplicate(),
            },
            { type: "separator" },
            {
              label: props.tab.pinned ? "Unpin tab" : "Pin tab",
              onSelect: () => props.onPin(),
            },
            { type: "separator" },
            {
              label: bookmarks().some(
                (entry) => entry.url === cleanLinkUrl(props.tab.url),
              )
                ? "Remove bookmark"
                : "Bookmark this tab",
              onSelect: () => props.onBookmark(),
            },
            {
              label: "Copy link address",
              onSelect: () => props.onCopyUrl(),
            },
            { type: "separator" },
            {
              label: "Group",
              submenu: [
                ...TAB_GROUP_COLORS.map((entry) => ({
                  label:
                    entry.color === props.tab.groupColor
                      ? `${entry.name} ✓`
                      : entry.name,
                  onSelect: () => props.onGroupColor(entry.color),
                })),
                { type: "separator" },
                {
                  label: "No group",
                  onSelect: () => props.onGroupColor(null),
                },
              ],
            },
            {
              label: "Split with this tab",
              onSelect: () => props.onSplitWith(),
            },
            { type: "separator" },
            {
              label: "Volume",
              submenu: [
                ...[0, 0.25, 0.5, 0.75, 1].map((level) => ({
                  label:
                    (tabVolumes()[props.tab.id] ?? 1) === level
                      ? `Volume: ${Math.round(level * 100)}% ✓`
                      : `Volume: ${Math.round(level * 100)}%`,
                  onSelect: () => props.onSetVolume(level),
                })),
                { type: "separator" },
                {
                  label: mutedTabs()[props.tab.id]
                    ? "Unmute this tab"
                    : "Mute this tab",
                  onSelect: () => props.onToggleMute(),
                },
              ],
            },
            { type: "separator" },
            {
              label: "Pop Out to Mini Window",
              onSelect: () => props.onPopOut(),
            },
            {
              label: "Archive tab",
              onSelect: () => props.onArchive(),
            },
            { type: "separator" },
            {
              label: "Close other tabs",
              onSelect: () => props.onCloseOthers(),
            },
            {
              label: "Close tab",
              onSelect: () => props.onClose(),
            },
          ],
          event.pagePosition,
        )
      }
      style={{
        flexDirection: "row",
        alignItems: "center",
        width: props.horizontal ? (props.tab.pinned ? 46 : 178) : undefined,
        paddingRight: 4,
        minHeight: 34,
        borderWidth: 1,
        borderColor:
          props.selected || props.multiSelected
            ? pal().hairline
            : "transparent",
        backgroundColor: props.multiSelected
          ? pal().chromeField
          : props.selected
            ? pal().chromeSelection
            : "transparent",
        borderRadius: 9,
        transitionProperty: "colors",
        transitionDuration: 120,
      }}
    >
      <View
        role="tab"
        testID={props.tab.page === "settings" ? "settings-tab" : undefined}
        accessibilityLabel={title()}
        accessibilityState={{ selected: props.selected || props.multiSelected }}
        tooltip={<FrameTooltip label={props.tab.url || title()} />}
        onPress={(event) => props.onSelect(event)}
        hoverStyle={{ backgroundColor: pal().rowHover }}
        focusVisibleStyle={{ backgroundColor: pal().rowHover }}
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: 9,
          height: 34,
          paddingHorizontal: 9,
          borderRadius: 8,
        }}
      >
        {props.tab.groupColor ? (
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: props.tab.groupColor,
            }}
          />
        ) : null}
        <TabMark tab={props.tab} selected={props.selected} />
        {props.tab.pinned ? null : (
          <Text
            style={{
              flex: 1,
              minWidth: 0,
              numberOfLines: 1,
              fontSize: 13,
              fontWeight: props.selected ? "600" : "400",
              color: props.selected ? pal().ink : pal().muted,
            }}
          >
            {title()}
          </Text>
        )}
      </View>
      {(props.tab.audio ||
        mutedTabs()[props.tab.id] ||
        (tabVolumes()[props.tab.id] ?? 1) !== 1) && (
        <FrameButton
          testID={`tab-volume-${props.tab.id}`}
          compact
          glyph="♪"
          icon={
            mutedTabs()[props.tab.id]
              ? "speaker.slash"
              : (tabVolumes()[props.tab.id] ?? 1) < 0.5
                ? "speaker.wave.1"
                : "speaker.wave.2"
          }
          label={`Volume for ${title()}`}
          onPress={() =>
            void Menu.popup([
              ...[0, 0.25, 0.5, 0.75, 1].map((level) => ({
                label:
                  (tabVolumes()[props.tab.id] ?? 1) === level
                    ? `Volume: ${Math.round(level * 100)}% ✓`
                    : `Volume: ${Math.round(level * 100)}%`,
                onSelect: () => props.onSetVolume(level),
              })),
              {
                label: mutedTabs()[props.tab.id]
                  ? "Unmute this tab"
                  : "Mute this tab",
                onSelect: () => props.onToggleMute(),
              },
            ])
          }
        />
      )}
      {(props.selected || hovered()) &&
      !(props.tab.pinned && props.horizontal) ? (
        <FrameButton
          compact
          glyph="×"
          icon="xmark"
          label={`Close ${title()}`}
          onPress={props.onClose}
        />
      ) : null}
    </View>
  );
}

export function ShelfSegmentTabs(props: {
  segments: ShelfPanel[];
  active: ShelfPanel;
  onSelect: (segment: ShelfPanel) => void;
}) {
  return (
    <Scroll horizontal style={{ height: 30, flexGrow: 0, flexShrink: 0 }}>
      <View style={{ flexDirection: "row", gap: 4 }}>
        <Each of={props.segments} key={(segment) => segment}>
          {(segment) => {
            const selected = props.active === segment();
            return (
              <View
                role="button"
                accessibilityLabel={`Segment ${segment()}`}
                onPress={() => props.onSelect(segment())}
                hoverStyle={{ backgroundColor: pal().rowHover }}
                focusVisibleStyle={{ backgroundColor: pal().rowHover }}
                style={{
                  height: 30,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  paddingHorizontal: 10,
                  borderRadius: 15,
                  borderWidth: 1,
                  borderColor: selected ? pal().hairline : "transparent",
                  backgroundColor: selected ? pal().rowSelected : "transparent",
                  transitionProperty: "colors",
                  transitionDuration: 120,
                }}
              >
                <SymbolIcon
                  name={SHELF_SEGMENT_ICONS[segment()]}
                  size={13}
                  color={selected ? pal().accent : pal().muted}
                  weight="medium"
                  style={{ width: 13, height: 13, pointerEvents: "none" }}
                />
                <Text
                  style={{
                    numberOfLines: 1,
                    fontSize: 12,
                    fontWeight: selected ? "600" : "500",
                    color: selected ? pal().accent : pal().ink,
                  }}
                >
                  {SHELF_SEGMENT_LABELS[segment()]}
                </Text>
              </View>
            );
          }}
        </Each>
      </View>
    </Scroll>
  );
}

/** One row of Settings → Toolbar: the button's icon, label and hint, its
 *  hide/show toggle and its ◀ ▶ move buttons. Electron reorders by dragging
 *  the band's buttons (and pins by right-clicking them); the PoC's band has
 *  no drag, so Settings moves them — as Electron's own Settings panel does —
 *  and the right-click menu on the band carries the hide/move items. */
export function ToolbarSettingsRow(props: {
  id: () => ToolbarButtonId;
  side: "nav" | "actions";
  layout: () => ToolbarLayoutState;
}) {
  const def = TOOLBAR_BUTTONS[props.id()];
  const hidden = (): boolean => props.layout().hidden.includes(props.id());
  const moveDisabledLeft = (): boolean =>
    props.layout()[props.side].indexOf(props.id()) <= 0;
  const moveDisabledRight = (): boolean =>
    props.layout()[props.side].indexOf(props.id()) >=
    props.layout()[props.side].length - 1;
  return (
    <View
      testID={`toolbar-setting-${props.id()}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingVertical: 3,
      }}
    >
      {def.icon ? (
        <SymbolIcon
          name={def.icon}
          size={14}
          color={hidden() ? pal().muted : pal().ink}
          weight="medium"
          style={{ width: 14, height: 14, pointerEvents: "none" }}
        />
      ) : (
        <Text
          style={{ fontSize: 13, color: hidden() ? pal().muted : pal().ink }}
        >
          {def.glyph ?? "•"}
        </Text>
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          style={{ fontSize: 12, color: hidden() ? pal().muted : pal().ink }}
        >
          {def.label}
        </Text>
        <Text style={{ fontSize: 10, color: pal().muted }}>{def.hint}</Text>
      </View>
      <View
        role="button"
        testID={`toolbar-hide-${props.id()}`}
        accessibilityLabel={`${hidden() ? "Show" : "Hide"} ${def.label}`}
        onPress={() => toggleToolbarButtonHidden(props.id())}
        hoverStyle={{ backgroundColor: pal().rowHover }}
        style={{
          paddingHorizontal: 8,
          paddingVertical: 4,
          borderRadius: 6,
          backgroundColor: pal().rowSelected,
        }}
      >
        <Text style={{ fontSize: 11, color: pal().accent }}>
          {hidden() ? "Show" : "Hide"}
        </Text>
      </View>
      <View
        role="button"
        testID={`toolbar-left-${props.id()}`}
        accessibilityLabel={`Move ${def.label} left`}
        disabled={moveDisabledLeft()}
        onPress={() => shiftToolbarButton(props.side, props.id(), -1)}
        hoverStyle={{ backgroundColor: pal().rowHover }}
        style={{
          width: 22,
          height: 22,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 6,
          backgroundColor: pal().field,
        }}
      >
        <Text style={{ fontSize: 10, color: pal().ink }}>◀</Text>
      </View>
      <View
        role="button"
        testID={`toolbar-right-${props.id()}`}
        accessibilityLabel={`Move ${def.label} right`}
        disabled={moveDisabledRight()}
        onPress={() => shiftToolbarButton(props.side, props.id(), 1)}
        hoverStyle={{ backgroundColor: pal().rowHover }}
        style={{
          width: 22,
          height: 22,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 6,
          backgroundColor: pal().field,
        }}
      >
        <Text style={{ fontSize: 10, color: pal().ink }}>▶</Text>
      </View>
    </View>
  );
}

/** One tab's row in Settings → Diagnostics: its title, then the frame's
 *  marks for it (active, loading, playing, pinned, slept, crashed, private,
 *  popped out, its space). Electron's task manager adds per-process CPU and
 *  memory here; WebKit exposes none to the frame. */
export function DiagnosticsTabRow(props: {
  tab: () => Tab;
  activeId: () => number;
  spaceName: (id: number) => string;
}) {
  const detail = (): string => {
    const tab = props.tab();
    const parts: string[] = [];
    if (tab.title && tab.title !== tab.url) parts.push(tab.url);
    const marks: string[] = [];
    if (tab.id === props.activeId()) marks.push("active");
    if (tab.loading) marks.push("loading");
    if (tab.audio) marks.push("♪");
    if (tab.screenShare) marks.push("sharing screen");
    if (tab.pinned) marks.push("pinned");
    if (tab.sleeping) marks.push("slept");
    if (tab.crashed) marks.push("crashed");
    if (tab.private) marks.push("private");
    if (tab.mini) marks.push("mini window");
    if (tab.page === "newtab") marks.push("new tab");
    if (marks.length > 0) parts.push(marks.join(" · "));
    const space = props.spaceName(tab.spaceId);
    if (space) parts.push(space);
    return parts.join(" · ");
  };
  return (
    <View style={{ paddingLeft: 14 }}>
      <Text
        style={{
          fontSize: 11,
          color: props.tab().id === props.activeId() ? pal().accent : pal().ink,
        }}
      >
        {props.tab().title || props.tab().url}
      </Text>
      {detail() ? (
        <Text style={{ fontSize: 10, color: pal().muted }}>{detail()}</Text>
      ) : null}
    </View>
  );
}

/** The swipe hint (src/preload/mac-trackpad-swipe.ts's presentation half):
 *  the edge card a trackpad swipe raises — an arrow, the direction and a
 *  progress bar that fills with the gesture. Electron's preload draws the
 *  same card (and can slide the page with it, as a setting; the PoC's
 *  page does not move). Hidden for tabs without a gesture in flight. The
 *  swipe signal is read per JSX attribute: a value computed in the body
 *  would go stale (the Each-row quirk). */
export function SwipeHintBadge(props: { tabId: number }) {
  // The settling tail (the page easing back to rest) hides the card:
  // the gesture is over once the fingers lift.
  const shown = (): boolean => {
    const hint = swipeHint();
    return hint?.tabId === props.tabId && !hint.settling;
  };
  const back = (): boolean => swipeHint()?.direction === "back";
  const progress = (): number => swipeHint()?.progress ?? 0;
  return (
    <View
      testID={`swipe-hint-${props.tabId}`}
      accessibilityElementsHidden
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        ...(back() ? { left: 0 } : { right: 0 }),
        width: 88,
        alignItems: "center",
        justifyContent: "center",
        pointerEvents: "none",
        display: shown() ? "flex" : "none",
        opacity: Math.min(1, progress() * 1.8),
      }}
    >
      <View
        style={{
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: 9,
          borderRadius: 16,
          ...glassSurface(8),
        }}
      >
        <Text style={{ fontSize: 24, color: pal().ink }}>
          {back() ? "←" : "→"}
        </Text>
        <Text style={{ fontSize: 12, fontWeight: "500", color: pal().ink }}>
          {back() ? "Back" : "Forward"}
        </Text>
        <View
          style={{
            width: 32,
            height: 2,
            borderRadius: 2,
            overflow: "hidden",
            backgroundColor: pal().hairline,
          }}
        >
          <View
            testID={`swipe-hint-fill-${props.tabId}`}
            style={{
              width: `${Math.round(progress() * 100)}%`,
              height: 2,
              borderRadius: 2,
              backgroundColor: pal().accent,
            }}
          />
        </View>
      </View>
    </View>
  );
}

export function SettingRow(props: {
  label: string;
  hint?: string;
  children: JSX.Element;
}) {
  return (
    <View
      style={{
        gap: 6,
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: pal().hairline,
      }}
    >
      <Text style={{ fontSize: 14, color: pal().ink }}>{props.label}</Text>
      <View style={{ width: "100%" }}>{props.children}</View>
      {props.hint ? (
        <Text style={{ fontSize: 12, color: pal().muted }}>{props.hint}</Text>
      ) : null}
    </View>
  );
}

/** A Switch with the frame's standard track/thumb, so the harness
 *  (and the eye) can press it. */
export function StyledSwitch(props: {
  checked: boolean;
  accessibilityLabel: string;
  onChange: (event: { checked: boolean }) => void;
}) {
  return (
    <Switch
      checked={props.checked}
      accessibilityLabel={props.accessibilityLabel}
      onChange={props.onChange}
      trackStyle={{
        width: 28,
        height: 16,
        borderRadius: 8,
        backgroundColor: props.checked ? pal().accent : pal().field,
      }}
      thumbStyle={{
        width: 12,
        height: 12,
        margin: 2,
        borderRadius: 6,
        backgroundColor: pal().ink,
        transform: [{ translateX: props.checked ? 12 : 0 }],
      }}
    />
  );
}

/** One site's row of Settings → Cookies and site data (extracted: `Each`
 *  rows track the signal reads made in JSX attribute expressions). */
export function SiteDataRowView(props: {
  host: string;
  cookies: number;
  classes: string[];
  storage: { bytes: number | null } | null;
  onClear: (host: string) => void;
}) {
  const choices = savedChoicesForHost(props.host);
  return (
    <View style={{ paddingVertical: 2, gap: 2 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        }}
      >
        <Text
          style={{
            fontSize: 11,
            color: pal().ink,
            flex: 1,
            minWidth: 0,
            numberOfLines: 1,
          }}
        >
          {props.host}
        </Text>
        <Text style={{ fontSize: 10, color: pal().muted }}>
          {describeSiteData(props)}
        </Text>
        <View
          role="button"
          accessibilityLabel={`Clear site data for ${props.host}`}
          onPress={() => props.onClear(props.host)}
          hoverStyle={{ backgroundColor: pal().rowHover }}
          style={{
            paddingHorizontal: 10,
            paddingVertical: 5,
            borderRadius: 6,
            backgroundColor: pal().rowSelected,
          }}
        >
          <Text style={{ fontSize: 11, color: pal().accent }}>Clear</Text>
        </View>
      </View>
      {choices.length > 0 ? (
        <Text style={{ fontSize: 10, color: pal().muted }}>
          Saved: {choices.join(" · ")}
        </Text>
      ) : null}
    </View>
  );
}

/** One site route's row (same `Each` rule): the pattern and its route,
 *  with a remove. */
export function SiteRouteRowView(props: {
  rule: SiteRoute;
  onRemove: (pattern: string) => void;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingVertical: 2,
      }}
    >
      <Text
        style={{
          fontSize: 11,
          color: pal().ink,
          flex: 1,
          minWidth: 0,
          numberOfLines: 1,
        }}
      >
        {`${props.rule.pattern} · ${
          props.rule.route === "direct" ? "Direct" : "Proxy (SSH)"
        }`}
      </Text>
      <FrameButton
        glyph="×"
        icon="xmark"
        label={`Remove route ${props.rule.pattern}`}
        onPress={() => props.onRemove(props.rule.pattern)}
      />
    </View>
  );
}

/** One browser profile's row of the import panel (same `Each` rule). */
export function ImportSourceRowView(props: {
  label: string;
  profile: string;
  hasBookmarks: boolean;
  hasHistory: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const marks = [
    props.hasBookmarks ? null : "no bookmarks",
    props.hasHistory ? null : "no history",
  ]
    .filter((mark): mark is string => mark !== null)
    .join(", ");
  return (
    <View
      role="button"
      accessibilityLabel={`Import from ${props.label} — ${props.profile}`}
      onPress={props.onSelect}
      hoverStyle={{ backgroundColor: pal().rowHover }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 6,
        backgroundColor: props.selected ? pal().rowSelected : pal().field,
      }}
    >
      <Text
        style={{
          fontSize: 11,
          color: props.selected ? pal().accent : pal().ink,
        }}
      >
        {`${props.label} — ${props.profile}`}
      </Text>
      {marks ? (
        <Text style={{ fontSize: 10, color: pal().muted }}>({marks})</Text>
      ) : null}
    </View>
  );
}
