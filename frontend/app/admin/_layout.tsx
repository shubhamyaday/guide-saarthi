import { Stack } from "expo-router";

import { Guard } from "@/src/components/Guard";
import { colors } from "@/src/theme";

export default function AdminStackLayout() {
  return (
    <Guard roles={["admin"]}>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.surface } }} />
    </Guard>
  );
}
