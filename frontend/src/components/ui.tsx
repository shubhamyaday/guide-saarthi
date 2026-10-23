import React, { useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  TextStyle,
  View,
  ViewStyle,
} from "react-native";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { colors, fonts, radius, spacing } from "@/src/theme";

export type IconName = React.ComponentProps<typeof Ionicons>["name"];

// ---------------------------------------------------------------------------
// Typography
// ---------------------------------------------------------------------------
type Variant = "display" | "title" | "h2" | "h3" | "body" | "caption" | "label";
export function Txt({
  variant = "body",
  color,
  style,
  children,
  numberOfLines,
  testID,
}: {
  variant?: Variant;
  color?: string;
  style?: StyleProp<TextStyle>;
  children: React.ReactNode;
  numberOfLines?: number;
  testID?: string;
}) {
  return (
    <Text testID={testID} numberOfLines={numberOfLines} style={[t[variant], color ? { color } : null, style]}>
      {children}
    </Text>
  );
}

const t = StyleSheet.create({
  display: { fontFamily: fonts.display, fontSize: 32, lineHeight: 40, color: colors.onSurface },
  title: { fontFamily: fonts.display, fontSize: 24, lineHeight: 32, color: colors.onSurface },
  h2: { fontFamily: fonts.display, fontSize: 20, lineHeight: 26, color: colors.onSurface },
  h3: { fontFamily: fonts.text, fontSize: 16, lineHeight: 22, color: colors.onSurface, fontWeight: "500" },
  body: { fontFamily: fonts.text, fontSize: 14, lineHeight: 21, color: colors.onSurfaceSecondary },
  caption: { fontFamily: fonts.text, fontSize: 12, lineHeight: 17, color: colors.muted },
  label: { fontFamily: fonts.text, fontSize: 13, lineHeight: 18, color: colors.cream, fontWeight: "500" },
});

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------
export function Button({
  title,
  onPress,
  variant = "primary",
  loading,
  disabled,
  icon,
  testID,
  small,
  style,
}: {
  title: string;
  onPress?: () => void;
  variant?: "primary" | "secondary" | "ghost" | "danger" | "success";
  loading?: boolean;
  disabled?: boolean;
  icon?: IconName;
  testID?: string;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const bg =
    variant === "primary"
      ? colors.brandPrimary
      : variant === "secondary"
        ? colors.brand
        : variant === "danger"
          ? colors.errorSoft
          : variant === "success"
            ? colors.successSoft
            : "transparent";
  const fg =
    variant === "primary"
      ? colors.onBrandPrimary
      : variant === "danger"
        ? colors.error
        : variant === "success"
          ? colors.success
          : variant === "ghost"
            ? colors.link
            : colors.onBrand;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        b.base,
        small && b.small,
        { backgroundColor: bg, opacity: disabled ? 0.45 : pressed ? 0.82 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] },
        variant === "ghost" && b.ghost,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          {icon && <Ionicons name={icon} size={small ? 16 : 18} color={fg} />}
          <Text style={[b.text, small && b.smallText, { color: fg }]}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

const b = StyleSheet.create({
  base: {
    minHeight: 52,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.xl,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
  },
  small: { minHeight: 40, paddingHorizontal: spacing.lg },
  ghost: { borderWidth: 1, borderColor: colors.link, backgroundColor: colors.surfaceSecondary },
  text: { fontFamily: fonts.text, fontSize: 16, fontWeight: "500" },
  smallText: { fontSize: 14 },
});

export function IconButton({
  icon,
  onPress,
  testID,
  color = colors.onSurface,
  size = 22,
  style,
}: {
  icon: IconName;
  onPress: () => void;
  testID: string;
  color?: string;
  size?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [ib.btn, { opacity: pressed ? 0.6 : 1 }, style]}
    >
      <Ionicons name={icon} size={size} color={color} />
    </Pressable>
  );
}
const ib = StyleSheet.create({
  btn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surfaceTertiary,
  },
});

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------
export function Field({
  label,
  error,
  hint,
  secure,
  testID,
  style,
  ...rest
}: TextInputProps & { label?: string; error?: string; hint?: string; secure?: boolean; testID: string }) {
  const [hidden, setHidden] = useState(true);
  const [focused, setFocused] = useState(false);
  return (
    <View style={f.wrap}>
      {label && <Txt variant="label">{label}</Txt>}
      <View style={[f.box, focused && f.focused, !!error && f.errorBox, rest.multiline && f.multiBox]}>
        <TextInput
          testID={testID}
          placeholderTextColor={colors.muted}
          style={[f.input, rest.multiline && f.multi, style]}
          secureTextEntry={secure && hidden}
          onFocus={(e) => {
            setFocused(true);
            rest.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            rest.onBlur?.(e);
          }}
          {...rest}
        />
        {secure && (
          <Pressable testID={`${testID}-toggle-visibility`} onPress={() => setHidden((h) => !h)} hitSlop={10} style={f.eye}>
            <Ionicons name={hidden ? "eye-outline" : "eye-off-outline"} size={20} color={colors.muted} />
          </Pressable>
        )}
      </View>
      {error ? (
        <Txt variant="caption" color={colors.error} testID={`${testID}-error`}>
          {error}
        </Txt>
      ) : hint ? (
        <Txt variant="caption">{hint}</Txt>
      ) : null}
    </View>
  );
}

const f = StyleSheet.create({
  wrap: { gap: spacing.xs + 2 },
  box: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surfaceTertiary,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 52,
  },
  multiBox: { alignItems: "flex-start" },
  focused: { borderColor: colors.link },
  errorBox: { borderColor: colors.error },
  input: {
    flex: 1,
    color: colors.onSurface,
    fontFamily: fonts.text,
    fontSize: 16,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    outlineStyle: "none" as any,
  },
  multi: { minHeight: 110, textAlignVertical: "top" },
  eye: { paddingHorizontal: spacing.md, height: 52, justifyContent: "center" },
});

// ---------------------------------------------------------------------------
// Chips
// ---------------------------------------------------------------------------
export function Chip({
  label,
  selected,
  onPress,
  testID,
  icon,
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  testID: string;
  icon?: IconName;
}) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => [
        c.chip,
        selected ? c.selected : null,
        { opacity: pressed ? 0.75 : 1 },
      ]}
    >
      {icon && <Ionicons name={icon} size={14} color={selected ? colors.onBrand : colors.link} />}
      <Text style={[c.text, { color: selected ? colors.onBrand : colors.onSurfaceSecondary }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export function ChipRow({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={[c.row, style]}
      contentContainerStyle={c.rowContent}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

export function ChipWrap({ children }: { children: React.ReactNode }) {
  return <View style={c.wrap}>{children}</View>;
}

const c = StyleSheet.create({
  chip: {
    height: 36,
    flexShrink: 0,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.surfaceTertiary,
    borderWidth: 1,
    borderColor: colors.border,
  },
  selected: { backgroundColor: colors.link, borderColor: colors.link },
  text: { fontFamily: fonts.text, fontSize: 13 },
  row: { flexGrow: 0, height: 56 },
  rowContent: { gap: spacing.sm, paddingHorizontal: spacing.lg, alignItems: "center" },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});

// ---------------------------------------------------------------------------
// Containers
// ---------------------------------------------------------------------------
export function Card({ children, style, testID }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  return (
    <View testID={testID} style={[cd.card, style]}>
      {children}
    </View>
  );
}
const cd = StyleSheet.create({
  card: {
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
    shadowColor: "#8A6A2F",
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
});

export function Badge({
  label,
  tone = "neutral",
  icon,
  testID,
}: {
  label: string;
  tone?: "gold" | "success" | "error" | "neutral" | "info";
  icon?: IconName;
  testID?: string;
}) {
  const map = {
    gold: [colors.goldSoft, colors.brandSecondary],
    success: [colors.successSoft, colors.success],
    error: [colors.errorSoft, colors.error],
    neutral: [colors.surfaceTertiary, colors.onSurfaceSecondary],
    info: [colors.purpleSoft, colors.lavender],
  } as const;
  const [bg, fg] = map[tone];
  return (
    <View testID={testID} style={[bd.badge, { backgroundColor: bg }]}>
      {icon && <Ionicons name={icon} size={12} color={fg} />}
      <Text style={[bd.text, { color: fg }]}>{label}</Text>
    </View>
  );
}
const bd = StyleSheet.create({
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 3,
    alignSelf: "flex-start",
  },
  text: { fontFamily: fonts.text, fontSize: 11, fontWeight: "500", letterSpacing: 0.3 },
});

export function VerifiedBadge() {
  return <Badge testID="verified-badge" label="Verified" tone="gold" icon="shield-checkmark" />;
}

export function StatusBadge({ status, testID }: { status: string; testID?: string }) {
  const tone =
    status === "approved" || status === "published" || status === "active"
      ? "success"
      : status === "rejected" || status === "suspended" || status === "hidden"
        ? "error"
        : status === "pending" || status === "draft"
          ? "gold"
          : "neutral";
  return <Badge testID={testID} label={status.charAt(0).toUpperCase() + status.slice(1)} tone={tone} />;
}

export function EmptyState({
  icon = "moon-outline",
  title,
  message,
  action,
  testID,
}: {
  icon?: IconName;
  title: string;
  message?: string;
  action?: React.ReactNode;
  testID?: string;
}) {
  return (
    <View testID={testID} style={es.wrap}>
      <View style={es.icon}>
        <Ionicons name={icon} size={30} color={colors.link} />
      </View>
      <Txt variant="h2" style={es.center}>
        {title}
      </Txt>
      {message && (
        <Txt variant="body" color={colors.muted} style={es.center}>
          {message}
        </Txt>
      )}
      {action}
    </View>
  );
}
const es = StyleSheet.create({
  wrap: { alignItems: "center", paddingVertical: spacing["2xl"], paddingHorizontal: spacing.xl, gap: spacing.md },
  icon: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: colors.goldSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  center: { textAlign: "center" },
});

export function LoadingView({ testID = "loading-indicator" }: { testID?: string }) {
  return (
    <View testID={testID} style={lv.wrap}>
      <ActivityIndicator size="large" color={colors.link} />
    </View>
  );
}
const lv = StyleSheet.create({ wrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing["2xl"] } });

export function ErrorView({ message, onRetry }: { message?: string; onRetry: () => void }) {
  return (
    <EmptyState
      testID="error-state"
      icon="cloud-offline-outline"
      title="Couldn't load this"
      message={message ?? "Please check your connection and try again."}
      action={<Button testID="retry-button" title="Retry" small onPress={onRetry} />}
    />
  );
}

// Sticky header for stack screens (handles top inset)
export function ScreenHeader({
  title,
  subtitle,
  back = true,
  right,
  testID = "screen-header",
}: {
  title: string;
  subtitle?: string;
  back?: boolean;
  right?: React.ReactNode;
  testID?: string;
}) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  return (
    <View testID={testID} style={[sh.wrap, { paddingTop: insets.top + spacing.sm }]}>
      {back && (
        <IconButton
          testID="header-back-button"
          icon="chevron-back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
        />
      )}
      <View style={sh.titles}>
        <Txt variant="h2" numberOfLines={1}>
          {title}
        </Txt>
        {subtitle && (
          <Txt variant="caption" numberOfLines={1}>
            {subtitle}
          </Txt>
        )}
      </View>
      {right}
    </View>
  );
}
const sh = StyleSheet.create({
  wrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  titles: { flex: 1 },
});

export function Avatar({ uri, name, size = 56, testID }: { uri?: string | null; name?: string; size?: number; testID?: string }) {
  const initials = (name ?? "?")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase())
    .join("");
  return (
    <View
      testID={testID}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        overflow: "hidden",
        backgroundColor: colors.brand,
        borderWidth: 1.5,
        borderColor: colors.brandPrimary,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {uri ? (
        <Image source={{ uri }} style={{ width: "100%", height: "100%" }} contentFit="cover" transition={200} />
      ) : (
        <Text style={{ color: colors.onBrand, fontFamily: fonts.display, fontSize: size * 0.36 }}>{initials}</Text>
      )}
    </View>
  );
}

export function SectionHeader({ title, caption, right }: { title: string; caption?: string; right?: React.ReactNode }) {
  return (
    <View style={sec.wrap}>
      <View style={{ flex: 1 }}>
        <Txt variant="h2">{title}</Txt>
        {caption && <Txt variant="caption">{caption}</Txt>}
      </View>
      {right}
    </View>
  );
}
const sec = StyleSheet.create({
  wrap: { flexDirection: "row", alignItems: "flex-end", paddingHorizontal: spacing.lg, gap: spacing.md },
});

export function InfoRow({ icon, label, value }: { icon: IconName; label: string; value: React.ReactNode }) {
  return (
    <View style={ir.row}>
      <Ionicons name={icon} size={18} color={colors.link} />
      <View style={{ flex: 1 }}>
        <Txt variant="caption">{label}</Txt>
        {typeof value === "string" ? <Txt variant="body">{value}</Txt> : value}
      </View>
    </View>
  );
}
const ir = StyleSheet.create({ row: { flexDirection: "row", gap: spacing.md, alignItems: "flex-start" } });

export function ToggleRow({
  label,
  caption,
  value,
  onChange,
  testID,
}: {
  label: string;
  caption?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  testID: string;
}) {
  return (
    <Pressable testID={testID} onPress={() => onChange(!value)} style={tr.row} accessibilityRole="switch" accessibilityState={{ checked: value }}>
      <View style={{ flex: 1 }}>
        <Txt variant="h3">{label}</Txt>
        {caption && <Txt variant="caption">{caption}</Txt>}
      </View>
      <View style={[tr.track, value && tr.trackOn]}>
        <View style={[tr.thumb, value && tr.thumbOn]} />
      </View>
    </Pressable>
  );
}
const tr = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 48 },
  track: { width: 50, height: 30, borderRadius: 15, backgroundColor: colors.surfaceTertiary, padding: 3, borderWidth: 1, borderColor: colors.border },
  trackOn: { backgroundColor: colors.link, borderColor: colors.link },
  thumb: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.muted },
  thumbOn: { backgroundColor: colors.onBrand, transform: [{ translateX: 20 }] },
});

// Bottom sheet style modal
export function Sheet({
  visible,
  onClose,
  title,
  children,
  testID,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  testID?: string;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={sm.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} testID="sheet-backdrop" />
        <View testID={testID} style={[sm.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={sm.handle} />
          <View style={sm.head}>
            <Txt variant="h2" style={{ flex: 1 }}>
              {title}
            </Txt>
            <IconButton testID="sheet-close-button" icon="close" onPress={onClose} />
          </View>
          {/* keyboardShouldPersistTaps: a tap on Save while the keyboard is open must submit, not just dismiss the keyboard */}
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: spacing.lg }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
const sm = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: "flex-end" },
  sheet: {
    backgroundColor: colors.surfaceSecondary,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    gap: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    maxWidth: 640,
    maxHeight: "92%",
    width: "100%",
    alignSelf: "center",
  },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border },
  head: { flexDirection: "row", alignItems: "center" },
});
