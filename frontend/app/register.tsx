import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { routeFor, useAuth } from "@/src/auth";
import { dobToApi } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { BirthDetailsForm, BirthValues, emptyBirth, validateBirth } from "@/src/components/BirthDetailsForm";
import { Button, Card, Field, ScreenHeader, Txt } from "@/src/components/ui";

export default function Register() {
  const { register } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [birth, setBirth] = useState<BirthValues>(emptyBirth());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const { errors: be, iso } = validateBirth(birth, dobToApi);
    const e: Record<string, string> = { ...(be as any) };
    if (!email.trim() && !phone.trim()) e.email = "Enter an email or a mobile number (at least one)";
    if (email.trim() && !/^\S+@\S+\.\S+$/.test(email.trim())) e.email = "Enter a valid email";
    if (phone.trim() && !/^\+?\d[\d\s-]{8,15}$/.test(phone.trim())) e.phone = "Enter a valid mobile number";
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password))
      e.password = "At least 8 characters with letters and numbers";
    if (confirm !== password) e.confirm = "Passwords do not match";
    setErrors(e);
    if (Object.keys(e).length) {
      toast("Please fix the highlighted fields", "error");
      return;
    }
    setBusy(true);
    try {
      const u = await register({
        email: email.trim() || null,
        phone: phone.trim() || null,
        password,
        full_name: birth.full_name.trim(),
        dob: iso,
        birth_time: birth.birth_time_unknown ? null : birth.birth_time,
        birth_time_unknown: birth.birth_time_unknown,
        sex: birth.sex,
        birthplace: birth.birthplace.trim(),
      });
      toast("Welcome to Saarthi", "success");
      router.replace(routeFor(u));
    } catch (err: any) {
      toast(err.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Create account" subtitle="Customer registration" />
      <KeyboardAwareScrollView
        bottomOffset={24}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
      >
        <Card>
          <Txt variant="h2">Your account</Txt>
          <Field
            testID="register-email-input"
            label="Email"
            placeholder="you@example.com"
            autoCapitalize="none"
            keyboardType="email-address"
            value={email}
            onChangeText={setEmail}
            error={errors.email}
          />
          <Field
            testID="register-phone-input"
            label="Mobile number"
            placeholder="98XXXXXXXX"
            keyboardType="phone-pad"
            value={phone}
            onChangeText={setPhone}
            error={errors.phone}
            hint="Enter an email, a mobile number or both. You can sign in with either."
          />
          <Field
            testID="register-password-input"
            label="Password"
            placeholder="At least 8 characters"
            secure
            value={password}
            onChangeText={setPassword}
            error={errors.password}
          />
          <Field
            testID="register-confirm-password-input"
            label="Confirm password"
            placeholder="Re-enter password"
            secure
            value={confirm}
            onChangeText={setConfirm}
            error={errors.confirm}
          />
        </Card>
        <Card>
          <Txt variant="h2">About you</Txt>
          <BirthDetailsForm values={birth} onChange={setBirth} errors={errors} />
        </Card>
        <Button testID="register-submit-button" title="Create account" onPress={submit} loading={busy} />
        <Txt variant="caption" style={{ textAlign: "center" }}>
          Expert accounts are created by the Saarthi team. Public registration is for customers only.
        </Txt>
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 640, width: "100%", alignSelf: "center" },
});
