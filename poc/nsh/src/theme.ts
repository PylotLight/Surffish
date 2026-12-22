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
    ink: "#f2f7fc",
    muted: "#b2c3d6",
    accent: "#7ee8da",
    rowHover: "#ffffff18",
    rowSelected: "#7ee8da2c",
    frame: "#08182eb0",
    field: "#ffffff12",
    panel: "#c8e0ff10",
    card: "#101c2d8f",
    hairline: "#ffffff24",
    chromeField: "#213650b8",
    chromeSelection: "#77dbff31",
    flyout: "#182433d8",
    glassTint: "#85c9ff20",
    shadow: "#00000052",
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
      field: theme() === "dark" ? "#243549" : opaque(base.field),
      panel: theme() === "dark" ? "#192939" : opaque(base.panel),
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

// The frame stays translucent. Only controls over the photo need their
// own material and a minimum contrast against bright skies.
export const chromeSurface = (radius: number): Partial<ViewStyle> => {
  const p = pal();
  const solid = reduceTransparency();
  return {
    borderRadius: radius,
    backgroundColor: solid
      ? p.chromeField
      : theme() === "dark"
        ? "#0a20399e"
        : "#edf7ffcf",
    ...(solid
      ? {}
      : {
          glassEffect: "regular" as const,
          glassTintColor: p.glassTint,
          backdropFilter: "blur(22px) saturate(1.4)",
          backgroundImage:
            "linear-gradient(155deg, #c9eeff1c, #ffffff03 60%, #93beff0c)",
        }),
    boxShadow: solid
      ? undefined
      : "0 4px 14px #020e222e, inset 0 1px 0 #ffffff30",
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
    backdropFilter: "blur(28px) saturate(1.55)",
    backgroundImage:
      "linear-gradient(160deg, #ffffff22, #ffffff08 45%, #ffffff03)",
    borderWidth: 1,
    borderColor: p.hairline,
    borderRadius: radius,
    boxShadow: floating
      ? `0 14px 36px ${p.shadow}, inset 0 1px 0 #ffffff24`
      : "inset 0 1px 0 #ffffff18",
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
      ? "linear-gradient(180deg, rgba(10,18,30,0.42) 0%, rgba(10,18,30,0.12) 48%, rgba(8,14,24,0.46) 100%)"
      : "radial-gradient(circle at 50% 10%, #849cff55, #ffffff00 75%)";
  if (newTabTheme() === "dim")
    return dark
      ? "linear-gradient(180deg, rgba(8,14,24,0.48) 0%, rgba(8,14,24,0.14) 50%, rgba(8,14,24,0.52) 100%)"
      : "radial-gradient(circle at 50% 5%, #a8b8d04a, #ffffff00 70%)";
  return dark
    ? "linear-gradient(180deg, #05183188 0%, #0a203657 35%, #081d3640 55%, #050f23dc 100%)"
    : "radial-gradient(circle at 50% 10%, #a9c5ff55, #ffffff00 70%)";
};
