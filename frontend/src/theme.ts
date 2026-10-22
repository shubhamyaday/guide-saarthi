// Design tokens for Saarthi. Dark only (midnight indigo + celestial gold).
// Keys match the "color" block of /app/design_guidelines.json.
import { useMemo } from "react";
import { Appearance, StyleSheet } from "react-native";

export type ColorScheme = "light" | "dark";

const dark = {
  surface: "#140D2E",
  onSurface: "#FFF8EB",
  surfaceSecondary: "#1E1640",
  onSurfaceSecondary: "#F6EFDF",
  surfaceTertiary: "#2A1F4C",
  onSurfaceTertiary: "#FFF8EB",
  surfaceInverse: "#FFF8EB",
  onSurfaceInverse: "#140D2E",
  muted: "#9892A6",

  brand: "#38216B",
  onBrand: "#FFF8EB",
  brandPrimary: "#D9A441",
  onBrandPrimary: "#140D2E",
  brandSecondary: "#FFE6A0",
  onBrandSecondary: "#140D2E",
  brandTertiary: "#8C5728",
  onBrandTertiary: "#FFF8EB",

  lavender: "#B9A2E8",
  cream: "#F6EFDF",
  charcoal: "#211D2B",
  goldSoft: "rgba(217,164,65,0.14)",
  purpleSoft: "rgba(56,33,107,0.55)",
  scrim: "rgba(20,13,46,0.92)",
  overlay: "rgba(8,5,20,0.72)",

  success: "#27966B",
  onSuccess: "#FFF8EB",
  successSoft: "rgba(39,150,107,0.18)",
  warning: "#D9A441",
  onWarning: "#140D2E",
  error: "#D94B4B",
  onError: "#FFF8EB",
  errorSoft: "rgba(217,75,75,0.16)",
  info: "#B9A2E8",
  onInfo: "#140D2E",

  border: "#2A1F4C",
  borderStrong: "#D9A441",
  divider: "#251C45",
};

export type ThemeColors = typeof dark;

export const defaultScheme = "dark" satisfies ColorScheme;
export const themes: { light?: ThemeColors; dark: ThemeColors } = { dark };
export const colors = dark;

export function setColorScheme(scheme: ColorScheme | null) {
  Appearance.setColorScheme?.(scheme ?? "unspecified");
}
setColorScheme?.("dark");

export function useTheme(): { scheme: ColorScheme; colors: ThemeColors } {
  return { scheme: "dark", colors: dark };
}

export const fonts = {
  display: "Playfair",
  text: "DMSans",
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, "2xl": 32, "3xl": 48 };
export const radius = { sm: 6, md: 12, lg: 20, pill: 999 };

export function makeStyles<T extends StyleSheet.NamedStyles<T> | StyleSheet.NamedStyles<any>>(
  factory: (colors: ThemeColors) => T & StyleSheet.NamedStyles<any>,
): () => T {
  return function useStyles(): T {
    const { colors: c } = useTheme();
    return useMemo(() => StyleSheet.create(factory(c)), [c]);
  };
}
