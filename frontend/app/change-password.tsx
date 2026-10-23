import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Redirect, useRouter } from "expo-router";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { routeFor, useAuth } from "@/src/auth";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Button, Card, Field, ScreenHeader, Txt } from "@/src/components/ui";

export default function ChangePassword() {
  const { user, applySession, signOut } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  if (!user) return <Redirect href="/login" />;
  const forced = user.must_change_password;

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!current) e.current = "Enter your current password";
    if (next.length < 8 || !/[A-Za-z]/.test(next) || !/\d/.test(next)) e.next = "At least 8 characters with letters and numbers";
    else if (next === current) e.next = "Choose a different password";
    if (confirm !== next) e.confirm = "Passwords do not match";
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const s = await api("/auth/change-password", { method: "POST", body: { current_password: current, new_password: next } });
      const u = await applySession(s);
      toast("Password updated", "success");
      router.replace(routeFor(u));
    } catch (err: any) {
      toast(err.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader
        title={forced ? "Set a new password" : "Change password"}
        subtitle={user.email ?? user.phone ?? undefined}
        back={!forced}
      />
      <KeyboardAwareScrollView
        bottomOffset={24}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
      >
        {forced && (
          <Card testID="forced-password-notice" style={{ backgroundColor: colors.goldSoft, borderColor: colors.brandPrimary }}>
            <Txt variant="h3" color={colors.brandSecondary}>
              Temporary password in use
            </Txt>
            <Txt variant="body">For your security, please replace your temporary password before continuing.</Txt>
          </Card>
        )}
        <Card>
          <Field testID="change-current-password-input" label={forced ? "Temporary password" : "Current password"} secure value={current} onChangeText={setCurrent} error={errors.current} />
          <Field testID="change-new-password-input" label="New password" secure value={next} onChangeText={setNext} error={errors.next} hint="At least 8 characters, letters and numbers" />
          <Field testID="change-confirm-password-input" label="Confirm new password" secure value={confirm} onChangeText={setConfirm} error={errors.confirm} onSubmitEditing={submit} />
        </Card>
        <Button testID="change-password-submit-button" title="Update password" onPress={submit} loading={busy} />
        {forced && (
          <Button
            testID="change-password-logout-button"
            title="Sign out"
            variant="ghost"
            onPress={async () => {
              await signOut();
              router.replace("/login");
            }}
          />
        )}
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 560, width: "100%", alignSelf: "center" },
});
