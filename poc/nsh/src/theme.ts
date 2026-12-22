import type { ViewStyle } from "nsh";
import brambleDark, { brambleLight } from "../assets/bramble-icon";
import {
  entranceFlip,
  frameOpacity,
  newTabTheme,
  reduceTransparency,
  theme,
} from "./state";
import type { Palette, Theme } from "./types";

export const brambleIcon = () =>
  theme() === "dark" ? brambleDark : brambleLight;

const PALETTES: Record<Theme, Palette> = {
  dark: {
    ink: "#ecf3fa",
    muted: "#a4b5c8",
    accent: "#a1e3da",
    rowHover: "#e1f0ff1c",
    rowSelected: "#7ee8d62a",
    frame: "#101b2d79",
    field: "#0b152b52",
    panel: "#c0dcff0d",
    card: "#111e31c4",
    hairline: "#e1f0ff21",
    chromeField: "#10192c46",
    chromeSelection: "#e1efff1c",
    flyout: "#202d3a",
    glassTint: "#9fc8ff12",
    shadow: "#00000045",
  },
  light: {
    ink: "#1b2733",
    muted: "#3c4e62",
    accent: "#0e7569",
    rowHover: "#1b273314",
    rowSelected: "#0e756922",
    frame: "#e1eaf4a6",
    field: "#ffffffb3",
    panel: "#1b273308",
    card: "#ffffffcf",
    hairline: "#1b273321",
    chromeField: "#ffffff66",
    chromeSelection: "#2945631a",
    flyout: "#e7edf5",
    glassTint: "#ffffff4d",
    shadow: "#1b273329",
  },
};

const withAlpha = (hex: string, factor: number): string => {
  const match = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})$/.exec(hex);
  if (!match) return hex;
  const alpha = Math.round(parseInt(match[2], 16) * factor);
  return `#${match[1]}${alpha.toString(16).padStart(2, "0")}`;
};

const opaque = (hex: string): string => {
  const match = /^#([0-9a-fA-F]{6})[0-9a-fA-F]{2}$/.exec(hex);
  return match ? `#${match[1]}ff` : hex;
};

export const pal = (): Palette => {
  const base = PALETTES[theme()];
  if (reduceTransparency()) {
    return {
      ...base,
      frame: opaque(base.frame),
      field: opaque(base.field),
      panel: opaque(base.panel),
      card: opaque(base.card),
      chromeField: opaque(base.chromeField),
      glassTint: opaque(base.glassTint),
    };
  }
  const factor = frameOpacity();
  if (factor >= 1) return base;
  return {
    ...base,
    frame: withAlpha(base.frame, factor),
    field: withAlpha(base.field, factor),
    panel: withAlpha(base.panel, factor),
    card: withAlpha(base.card, factor),
    chromeField: withAlpha(base.chromeField, factor),
    glassTint: withAlpha(base.glassTint, factor),
  };
};

// The glass recipe every floating surface shares: Apple's glass material
// where the system draws it (macOS 26+), a blur fallback before that, a
// directional sheen, a one-point inset highlight along the raised edge and
// — for the floating ones — an elevation shadow. Surfaces keep their own
// radius; the translucent palette does the rest.
export const glassSurface = (
  radius: number,
  floating = true,
): Partial<ViewStyle> => {
  const p = pal();
  return {
    glassEffect: "regular",
    glassTintColor: p.glassTint,
    backdropFilter: "blur(28px) saturate(1.5)",
    backgroundImage: "linear-gradient(155deg, #ffffff16, #ffffff03)",
    borderWidth: 1,
    borderColor: p.hairline,
    borderRadius: radius,
    boxShadow: floating
      ? `0 12px 32px ${p.shadow}, inset 0 1px 0 #ffffff16`
      : "inset 0 1px 0 #ffffff10",
  };
};

// The frosted scrim behind a palette, the overview, the certificate panel
// and the glance sheet: the frame's ground, blurred, so what's beneath
// reads as depth instead of a flat wash. It fades in with the entrance.
export const scrimStyle = (): Partial<ViewStyle> => ({
  position: "absolute",
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  backgroundColor: pal().frame,
  backdropFilter: "blur(14px)",
  opacity: entranceFlip() ? 0.72 : 0,
  transitionProperty: "opacity",
  transitionDuration: 160,
});

export const newTabBackground = (): string =>
  newTabTheme() === "dim"
    ? pal().frame
    : newTabTheme() === "tint"
      ? pal().rowSelected
      : pal().card;

export const newTabGlow = (): string => {
  const dark = theme() === "dark";
  if (newTabTheme() === "tint")
    return dark
      ? "radial-gradient(circle at 50% 10%, #799aff55, #17233100 75%)"
      : "radial-gradient(circle at 50% 10%, #849cff55, #ffffff00 75%)";
  if (newTabTheme() === "dim")
    return dark
      ? "radial-gradient(circle at 50% 5%, #7288a42b, #17233100 70%)"
      : "radial-gradient(circle at 50% 5%, #a8b8d04a, #ffffff00 70%)";
  return dark
    ? "radial-gradient(circle at 50% 10%, #769dd93a, #17233100 70%)"
    : "radial-gradient(circle at 50% 10%, #a9c5ff55, #ffffff00 70%)";
};
