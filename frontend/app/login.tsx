import React, { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { Redirect, useRouter } from "expo-router";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { routeFor, useAuth } from "@/src/auth";
import { colors, radius, spacing } from "@/src/theme";
import { Button, Field, Txt } from "@/src/components/ui";

export default function Login() {
  const { user, signIn } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (user && !busy) return <Redirect href={routeFor(user)} />;

  const submit = async () => {
    setError("");
    if (!/^\S+@\S+\.\S+$/.test(email.trim()) || !password) {
      setError("Enter your email and password");
      return;
    }
    setBusy(true);
    try {
      const u = await signIn(email, password);
      router.replace(routeFor(u));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <LinearGradient colors={[colors.brand, colors.surface, colors.surface]} locations={[0, 0.55, 1]} style={StyleSheet.absoluteFill} />
      <KeyboardAwareScrollView
        bottomOffset={24}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.xl, paddingBottom: insets.bottom + spacing.xl }]}
      >
        <View style={styles.brand}>
          <Image testID="login-logo" source={require("../assets/images/logo.png")} style={styles.logo} contentFit="contain" />
          <Txt variant="display" testID="login-app-name">
            Saarthi
          </Txt>
          <Txt variant="body" color={colors.brandSecondary}>
            Find your guide. Find your way.
          </Txt>
        </View>

        <View style={styles.card}>
          <Txt variant="title">Welcome back</Txt>
          <Txt variant="caption">Customers, experts and admins sign in here.</Txt>
          {!!error && (
            <View style={styles.error} testID="login-error">
              <Txt variant="body" color={colors.error}>
                {error}
              </Txt>
            </View>
          )}
          <Field
            testID="login-email-input"
            label="Email"
            placeholder="you@example.com"
            autoCapitalize="none"
            keyboardType="email-address"
            autoComplete="email"
            value={email}
            onChangeText={setEmail}
          />
          <Field
            testID="login-password-input"
            label="Password"
            placeholder="Your password"
            secure
            autoComplete="password"
            value={password}
            onChangeText={setPassword}
            onSubmitEditing={submit}
            returnKeyType="go"
          />
          <Pressable testID="login-forgot-password-link" onPress={() => router.push("/forgot-password")} style={styles.forgot}>
            <Txt variant="label" color={colors.brandPrimary}>
              Forgot password?
            </Txt>
          </Pressable>
          <Button testID="login-submit-button" title="Sign in" onPress={submit} loading={busy} />
        </View>

        <View style={styles.footer}>
          <Txt variant="body">New to Saarthi?</Txt>
          <Pressable testID="login-register-link" onPress={() => router.push("/register")} hitSlop={8}>
            <Txt variant="h3" color={colors.brandPrimary}>
              Create an account
            </Txt>
          </Pressable>
        </View>
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { flexGrow: 1, justifyContent: "center", paddingHorizontal: spacing.xl, gap: spacing.xl, maxWidth: 480, width: "100%", alignSelf: "center" },
  brand: { alignItems: "center", gap: spacing.xs },
  logo: { width: 150, height: 150, marginBottom: spacing.sm, borderRadius: 75, borderWidth: 1, borderColor: "rgba(217,164,65,0.4)" },
  card: {
    backgroundColor: "rgba(30,22,64,0.85)",
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: "rgba(217,164,65,0.25)",
    padding: spacing.xl,
    gap: spacing.lg,
  },
  error: { backgroundColor: colors.errorSoft, borderRadius: radius.md, padding: spacing.md, borderWidth: 1, borderColor: colors.error },
  forgot: { alignSelf: "flex-end", minHeight: 32, justifyContent: "center", marginTop: -spacing.sm },
  footer: { flexDirection: "row", justifyContent: "center", gap: spacing.sm, alignItems: "center" },
});
