import { StyleSheet, View } from "react-native";
import { Redirect } from "expo-router";
import { Image } from "expo-image";

import { routeFor, useAuth } from "@/src/auth";

// Brand splash shown only while the saved session is being checked (no artificial delay).
export default function Index() {
  const { user, loading } = useAuth();
  if (!loading) return <Redirect href={routeFor(user)} />;
  return (
    <View style={styles.container} testID="splash-screen">
      <Image source={require("../assets/images/splash-full.jpg")} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="center" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FFF8EA" },
});
