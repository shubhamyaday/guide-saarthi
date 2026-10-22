import React from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { colors, spacing } from "@/src/theme";
import { BannerCarousel, HomeSections } from "@/src/components/HomeContent";
import { Badge, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

export default function HomePreview() {
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["admin-home-preview"], queryFn: () => api("/admin/home/preview") });
  return (
    <View style={styles.root}>
      <ScreenHeader title="Home preview" subtitle="Draft layout with live data" />
      {!q.data ? <LoadingView /> : (
        <ScrollView contentContainerStyle={{ paddingVertical: spacing.lg, paddingBottom: insets.bottom + spacing.xl, gap: spacing.xl }} testID="home-preview">
          <View style={{ paddingHorizontal: spacing.lg, gap: spacing.xs }}>
            <Badge label="Preview — not visible to customers until published" tone="gold" />
            <Txt variant="caption">Draft banners are included and marked. Empty sections are hidden from customers.</Txt>
          </View>
          <BannerCarousel banners={q.data.banners} preview />
          <HomeSections sections={q.data.sections} preview />
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ root: { flex: 1, backgroundColor: colors.surface } });
