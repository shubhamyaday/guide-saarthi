// Design tokens for Saarthi. Dark only (midnight indigo + celestial gold).
// Keys match the "color" block of /app/design_guidelines.json.
import { useMemo } from "react";
import { Appearance, ImageStyle, StyleSheet, TextStyle, ViewStyle } from "react-native";

export type ColorScheme = "light" | "dark";

const dark = {
  // Saarthi light palette (name kept for compatibility)
  surface: "#FFF8EA",
  onSurface: "#29233A",
  surfaceSecondary: "#FFFFFF",
  onSurfaceSecondary: "#4A4358",
  surfaceTertiary: "#FBF4E6",
  onSurfaceTertiary: "#29233A",
  surfaceInverse: "#29233A",
  onSurfaceInverse: "#FFF8EA",
  muted: "#7A7287",

  brand: "#2456A6",
  onBrand: "#FFFFFF",
  brandPrimary: "#F4C45E",
  onBrandPrimary: "#29233A",
  brandSecondary: "#8A5A12",
  onBrandSecondary: "#FFFFFF",
  brandTertiary: "#E9D8B8",
  onBrandTertiary: "#29233A",
  link: "#2456A6",

  lavender: "#2456A6",
  cream: "#3A3348",
  charcoal: "#29233A",
  goldSoft: "#FDF0D2",
  purpleSoft: "#EAF0FA",
  scrim: "rgba(255,255,255,0.97)",
  overlay: "rgba(41,35,58,0.45)",

  success: "#1F8A5B",
  onSuccess: "#FFFFFF",
  successSoft: "#E9F4ED",
  warning: "#B7791F",
  onWarning: "#FFFFFF",
  error: "#C43D3D",
  onError: "#FFFFFF",
  errorSoft: "#FBE9E9",
  info: "#2456A6",
  onInfo: "#FFFFFF",

  border: "#E9D8B8",
  borderStrong: "#F4C45E",
  divider: "#F1E6D0",
};

export type ThemeColors = typeof dark;

export const defaultScheme = "light" satisfies ColorScheme;
export const themes: { light: ThemeColors; dark: ThemeColors } = { light: dark, dark };
export const colors = dark;

export function setColorScheme(scheme: ColorScheme | null) {
  Appearance.setColorScheme?.(scheme ?? "unspecified");
}
setColorScheme?.("light");

export function useTheme(): { scheme: ColorScheme; colors: ThemeColors } {
  return { scheme: "light", colors: dark };
}

export const fonts = {
  display: "Playfair",
  text: "DMSans",
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, "2xl": 32, "3xl": 48 };
export const radius = { sm: 6, md: 12, lg: 20, pill: 999 };

type NamedStyles<T> = { [P in keyof T]: ViewStyle | TextStyle | ImageStyle };

export function makeStyles<T extends NamedStyles<T>>(
  factory: (colors: ThemeColors) => T & NamedStyles<any>,
): () => T {
  return function useStyles(): T {
    const { colors: c } = useTheme();
    return useMemo(() => StyleSheet.create(factory(c)), [c]);
  };
}
