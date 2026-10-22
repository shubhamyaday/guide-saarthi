import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Redirect } from "expo-router";
import { Image } from "expo-image";

import { routeFor, useAuth } from "@/src/auth";
import { colors, spacing } from "@/src/theme";
import { Txt } from "@/src/components/ui";

export default function Index() {
  const { user, loading } = useAuth();
  if (!loading) return <Redirect href={routeFor(user)} />;
  return (
    <View style={styles.container} testID="splash-screen">
      <Image source={require("../assets/images/logo.png")} style={styles.logo} contentFit="contain" />
      <Txt variant="display">Saarthi</Txt>
      <ActivityIndicator color={colors.brandPrimary} style={{ marginTop: spacing.lg }} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", gap: spacing.md },
  logo: { width: 160, height: 160 },
});
