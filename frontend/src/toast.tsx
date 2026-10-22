import React, { createContext, useCallback, useContext, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, { FadeInUp, FadeOutUp } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { colors, fonts, radius, spacing } from "@/src/theme";

type Tone = "success" | "error" | "info";
type ToastState = { id: number; message: string; tone: Tone } | null;
const Ctx = createContext<(message: string, tone?: Tone) => void>(() => {});

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<ToastState>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const insets = useSafeAreaInsets();

  const show = useCallback((message: string, tone: Tone = "info") => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ id: Date.now(), message, tone });
    timer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const toneColor = toast?.tone === "error" ? colors.error : toast?.tone === "success" ? colors.success : colors.brandPrimary;
  const icon = toast?.tone === "error" ? "alert-circle" : toast?.tone === "success" ? "checkmark-circle" : "information-circle";

  return (
    <Ctx.Provider value={show}>
      {children}
      {toast && (
        <Animated.View
          key={toast.id}
          entering={FadeInUp}
          exiting={FadeOutUp}
          style={[styles.wrap, { top: insets.top + spacing.sm, pointerEvents: "none" }]}
        >
          <View testID="toast-message" style={[styles.toast, { borderColor: toneColor }]}>
            <Ionicons name={icon} size={20} color={toneColor} />
            <Text style={styles.text}>{toast.message}</Text>
          </View>
        </Animated.View>
      )}
    </Ctx.Provider>
  );
}

export function useToast() {
  return useContext(Ctx);
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: spacing.lg, right: spacing.lg, alignItems: "center" },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.scrim,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    maxWidth: 520,
    width: "100%",
  },
  text: { color: colors.onSurface, fontFamily: fonts.text, fontSize: 14, flex: 1 },
});
